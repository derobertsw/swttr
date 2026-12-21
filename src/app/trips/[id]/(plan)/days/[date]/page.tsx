"use client";

import { use, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { toast } from "sonner";
import { ChevronRight, CloudOff, Loader2, MapPin } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { chipClassName } from "@/components/ui/chip";
import { segmentedGroupClassName, segmentedItemClassName } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import {
  GarmentGlyph,
  MemberAvatar,
  SectionLabel,
  TripError,
  WeatherGlyph,
  formatDateRange,
  inferWeatherKind,
  sectionLabelClassName,
  sentenceCase,
} from "@/components/trips/trip-primitives";
import { cn } from "@/lib/utils";
import { useTrip } from "@/hooks/useTrip";
import { useUserId } from "@/hooks/useUserId";
import { SavedKitView } from "@/components/trips/SavedKitView";
import { TripDayFeedback } from "@/components/OutingFeedback";
import { PlanMyLayersButton, useTripDayOuting } from "@/components/trips/TripDayGearUp";
import { CopyDayCard } from "@/components/trips/CopyDayCard";
import { canEditMemberKit } from "@/lib/trip-permissions";
import { kitAdvice, kitWear } from "@/lib/trip-saved-kits";
import { DayStart, DayTonight } from "@/components/trips/TripStays";
import { possessive } from "@/components/trips/LodgingEditor";
import { DayMeetControls } from "@/components/trips/DayMeet";
import { DayNotesControls } from "@/components/trips/DayNotes";
import { DayAccessPoint } from "@/components/trips/DayAccessPoint";
import { DayDrive, useDriveEstimates } from "@/components/trips/DriveEstimate";
import { DayTourPlan } from "@/components/trips/TourPlan";
import { ConditionsTask, DayConditions } from "@/components/trips/DayConditions";
import { DayEquipment } from "@/components/trips/TouringEquipment";
import { CrewPreparation, DayChecks } from "@/components/trips/DayChecks";
import { accessPointFor } from "@/lib/trip-location";
import { useTemperatureUnit } from "@/components/TemperatureUnitProvider";
import { formatTemperature } from "@/lib/temperature";
import { TOUR_ACTIVITY, TRIP_ACTIVITY_OPTIONS, tripActivityLabel, tripActivityNeedsClothing } from "@/lib/trip-activities";
import { outfitMismatches } from "@/lib/trip-kit-fit";
import { errorMessage, tripRequest } from "@/lib/trip-requests";
import { LocationAutocomplete, searchStateProps } from "@/components/LocationAutocomplete";
import { ForecastPointLine } from "@/components/WeatherSourceDetails";
import { searchKindFor, tripPlaceFrom } from "@/lib/locationSuggestion";
import { useLocationSearch } from "@/hooks/useLocationSearch";
import { useReturnFocus } from "@/hooks/useReturnFocus";
import { ItineraryChangeSheet } from "@/components/trips/ItineraryChangeSheet";
import type { TripDayForecastResponse } from "@/types/trip-coverage";
import type { TripDayParticipation, TripEffort, TripKitState, TripMember, TripMemberDayKit, TripPlace, TripStop } from "@/types/trips";

const KIT_SLOTS = ["shirt", "midlayer", "jacket", "shell", "pants", "gloves"] as const;
const EFFORT_OPTIONS: TripEffort[] = ["easy", "steady", "hard"];
// "ok" only means nothing is flagged: an empty kit is Not started, never OK (#336).
const KIT_FLAG_LABEL: Record<Exclude<TripKitState, "ok">, string> = { warn: "Needs help", missing: "Missing" };
// Dims a control that ignores taps while a save runs. aria-disabled, unlike
// disabled, keeps a keyboard user's focus on the control they used.
const savingClassName = "aria-disabled:cursor-progress aria-disabled:opacity-50";
const NOT_TAKING_PART: Record<Exclude<TripDayParticipation, "participating">, string> = {
  skipping: "Not taking part", not_on_trip: "Not on the trip",
};

/** The saved day plan, including access, conditions, crew kits, touring notes and day checks. */
export default function DayDetailPage({
  params,
}: {
  params: Promise<{ id: string; date: string }>;
}) {
  const { id, date } = use(params);
  const { data, loading, error, refresh } = useTrip(id);
  const userId = useUserId();
  const drive = useDriveEstimates(data);
  const [weatherAttempt, setWeatherAttempt] = useState(0);
  const [weatherResult, setWeatherResult] = useState<{
    key: string;
    result: TripDayForecastResponse;
  } | null>(null);

  const day = data?.days.find((d) => d.date === date);
  const assignedStop = day?.stop_id ? data?.stops.find((s) => s.id === day.stop_id) : undefined;
  // Fall back to the trip's first stop (its "base location") when this day
  // doesn't have a stop of its own, so forecasts still work for solo trips
  // and travel days without a planned stop.
  const baseStop = data?.stops[0];
  const effectiveStop = assignedStop ?? baseStop;
  const usingBaseFallback = !assignedStop && !!baseStop;
  // Forecasts are stored with the stop/date they were fetched for, so one never
  // shows against a different stop.
  const hasCoords = typeof effectiveStop?.latitude === "number" && Number.isFinite(effectiveStop.latitude)
    && typeof effectiveStop.longitude === "number" && Number.isFinite(effectiveStop.longitude);
  const weatherKey = hasCoords
    ? `${id}:${effectiveStop?.latitude},${effectiveStop?.longitude},${effectiveStop?.resort_id ?? ""},${effectiveStop?.forecast_elevation_m ?? ""},${date}:${weatherAttempt}`
    : null;
  const forecast = weatherKey && weatherResult?.key === weatherKey ? weatherResult.result : null;

  useEffect(() => {
    if (!weatherKey) return;
    let cancelled = false;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 20_000);
    fetch(`/api/v1/trips/${id}/days/${date}/weather`, { signal: controller.signal })
      .then(async (response) => {
        if (!response.ok) throw new Error("Forecast request failed");
        const body = await response.json() as TripDayForecastResponse;
        if (!body?.forecast || !["not_requested", "available", "partial", "unavailable", "error"].includes(body.forecast.status)) {
          throw new Error("Invalid forecast response");
        }
        if (["available", "partial"].includes(body.forecast.status) &&
          (!body.weather || ![body.weather.tempF, body.weather.wind, body.weather.precip].every((value) => typeof value === "number" && Number.isFinite(value)))) {
          throw new Error("Invalid weather values");
        }
        if (!cancelled) setWeatherResult({ key: weatherKey, result: body });
      })
      .catch(() => {
        if (!cancelled) setWeatherResult({ key: weatherKey, result: {
          forecast: { status: "error", availableHours: 0, expectedHours: 16, reason: "service_error",
            message: "Couldn't load the forecast. Retry weather or plan your kit manually." },
          weather: null,
        } });
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [weatherKey, id, date]);

  // Links from the trip map open an editor here, like #getting-there-<date>,
  // and Back to day returns there. Focus follows, so keyboard and screen
  // reader users continue from that heading, not the top of the page (#235);
  // a target that can't take focus ignores it. Cold links resolve before the
  // async day plan renders. Those ids are plain ASCII, so the fragment is
  // matched as is: decoding a malformed one like #% would throw.
  const restoredHash = useRef(false);
  useEffect(() => {
    if (restoredHash.current || !day || !window.location.hash) return;
    const target = document.getElementById(window.location.hash.slice(1));
    if (!target) return;
    restoredHash.current = true;
    target.scrollIntoView({ block: "start", behavior: "instant" });
    target.focus({ preventScroll: true });
  }, [day]);

  const dateObj = new Date(`${date}T00:00:00`);
  const canCreateDay = !!data && /^\d{4}-\d{2}-\d{2}$/.test(date)
    && Number.isFinite(dateObj.getTime())
    && dateObj.getFullYear() === Number(date.slice(0, 4))
    && dateObj.getMonth() + 1 === Number(date.slice(5, 7))
    && dateObj.getDate() === Number(date.slice(8, 10))
    && date >= data.trip.start_date && date <= data.trip.end_date;
  const dateLabel = dateObj.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });

  const activeMembers = useMemo(
    () => data?.members.filter((m) => m.status !== "left") ?? [],
    [data?.members]
  );
  const me = activeMembers.find((m) => m.user_id !== null && m.user_id === userId);
  const kitFor = (member: TripMember) => data?.kits.find((k) => k.trip_member_id === member.id && k.trip_day_id === day?.id);
  const myKit = me ? kitFor(me) : undefined;
  // Whether each person takes part this day, from their trip dates (#331).
  // People without per-person lodging read as taking part, as before it.
  const participationOf = (member: TripMember): TripDayParticipation =>
    data?.lodging?.people.find((person) => person.member_id === member.id)?.days.find((entry) => entry.date === date)?.participation ?? "participating";
  const myParticipation = me ? participationOf(me) : "participating";
  // The activity the header shows: the day's own, or its stop's first.
  const activity = day?.activity ?? effectiveStop?.activities[0] ?? null;
  // Travel and Rest days, and days someone isn't taking part, have no clothing to plan (#334).
  const needsClothing = tripActivityNeedsClothing(activity);
  const hasKit = (kit: TripMemberDayKit | undefined) => !!kit?.outfit || !!kit?.items.length;
  const planMyKit = needsClothing && myParticipation === "participating";
  const crew = activeMembers.filter((m) => m !== me);
  const crewKits = crew.filter((m) => hasKit(kitFor(m)) || (needsClothing && participationOf(m) === "participating"));
  const crewAway = crew.filter((m) => !crewKits.includes(m) && participationOf(m) !== "participating");
  const tourPlan = data?.tour_plans?.find((plan) => plan.date === date);
  const isOrganizer = !!userId && data?.trip.owner_user_id === userId;
  // The day's meet time, for every sport (#333), at the day's access point (#208, #210).
  const meet = data?.meets?.find((entry) => entry.date === date);
  const meetingPoint = data && day ? accessPointFor(data.stops, day)?.location.label ?? null : null;
  // Whether Gear up can plan this person's layers for the day, worked out by the server (#335).
  const dayOuting = useTripDayOuting(id, date, data ?? null, !!day && !!me && (planMyKit || !!myKit?.outfit));
  const fitOf = (kit: TripMemberDayKit | undefined) =>
    kit?.outfit && day ? outfitMismatches(kit.outfit, { date, activity: day.activity, stop: effectiveStop ?? null }) : [];

  const dayIndex = data?.days.findIndex((d) => d.date === date) ?? -1;

  return (
    // The workspace around it holds the trip's days: a list beside the day on
    // wide screens, a date strip above it on narrow ones (#330). The day's
    // parts sit on the page without cards, apart by spacing and headings, in
    // the brief's reading order (#334): what the day is, the meet and your
    // way there and back, the tour and its conditions, then clothing and crew.
    <div className="flex w-full max-w-3xl flex-col gap-8">
      {loading && <Skeleton className="h-32 w-full rounded-card" />}
      {error && <TripError onRetry={data ? undefined : () => void refresh()}>{error}</TripError>}

      {data && !day && (
        <MissingDayPlan tripId={id} date={date} dateLabel={dateLabel} canCreate={canCreateDay} tripDates={formatDateRange(data.trip.start_date, data.trip.end_date)} onSaved={refresh} />
      )}
      {data && day && (
        <>
          <header>
            <SectionLabel>Day {dayIndex + 1} of {data.days.length}</SectionLabel>
            <h1 id="trip-day-heading" tabIndex={-1} className="mt-1 text-title font-semibold text-foreground md:text-title-lg">
              {dateLabel}
            </h1>
            <p className="mt-1 break-words text-base text-foreground">
              {activity ? tripActivityLabel(activity) : "Activity not set"}
              {effectiveStop && <> · {effectiveStop.name}{usingBaseFallback && <span className="text-muted-foreground"> · base location</span>}</>}
            </p>
            {activity === TOUR_ACTIVITY && tourPlan && <p className="break-words text-base text-foreground">Route: {tourPlan.objective}</p>}
            {me && myParticipation !== "participating" && (
              <p className="mt-1 text-base text-muted-foreground">
                {myParticipation === "skipping" ? "You're not taking part this day." : "You're not on the trip this day."}
              </p>
            )}
            {!activity && <a href="#day-activity-heading" className="inline-flex min-h-11 items-center text-sm font-semibold text-primary">Choose an activity</a>}
            <ConditionsTask data={data} date={date} activity={activity} userId={userId} />
            {/* The brief's clothing step: layers to plan, or the ones saved (#335). */}
            {me && myKit?.outfit ? (
              <a href={`#kit-${me.id}`} className="inline-flex min-h-11 items-center text-sm font-semibold text-primary">Review saved layers</a>
            ) : planMyKit && dayOuting.outing?.status === "ready" && (
              <div className="mt-2"><PlanMyLayersButton day={dayOuting.outing} /></div>
            )}
          </header>

          <DayStart data={data} date={date} meet={meet} meetingPoint={meetingPoint} meetExpected={!!activity && needsClothing} notes={day.notes} memberId={me?.id}>
            {isOrganizer && <>
              <DayMeetControls tripId={id} day={day} dateLabel={dateLabel} onSaved={refresh} />
              <DayNotesControls tripId={id} day={day} dateLabel={dateLabel} onSaved={refresh} />
            </>}
          </DayStart>

          <DayAccessPoint data={data} day={day} dateLabel={dateLabel} canEdit={data.trip.owner_user_id === userId} onSaved={() => void refresh()}>
            <DayDrive data={data} date={date} dateLabel={dateLabel} drive={drive} canEdit={data.trip.owner_user_id === userId} onSaved={refresh} memberId={me?.id} />
            {activity === TOUR_ACTIVITY && tourPlan?.approach_notes && <div className="mt-3 border-t border-border pt-3">
              <h3 className="text-sm font-medium text-muted-foreground">Approach (ski or walk)</h3>
              <p className="mt-1 whitespace-pre-wrap break-words text-base text-foreground">{tourPlan.approach_notes}</p>
            </div>}
            {/* The map opens on its own page, so My kit stays where it is (#234). */}
            <Link href={`/trips/${id}/map?date=${encodeURIComponent(date)}&from=day`} className="mt-2 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary">
              <MapPin className="size-4" aria-hidden />View day map
            </Link>
          </DayAccessPoint>

          <DayTonight data={data} date={date} memberId={me?.id} />

          <DayTourPlan
            data={data}
            date={date}
            dateLabel={dateLabel}
            activity={activity}
            canEdit={!!userId && data.trip.owner_user_id === userId}
            onSaved={refresh}
            onRestore={async () => {
              await tripRequest(`/api/v1/trips/${id}/days/${date}`, "PATCH", { activity: TOUR_ACTIVITY });
              await refresh();
            }}
          />

          <DayConditions data={data} date={date} dateLabel={dateLabel} activity={activity} userId={userId} onSaved={refresh} />

          <WeatherCard
            tripId={id}
            date={date}
            dateLabel={dateLabel}
            stop={effectiveStop ?? null}
            activity={day?.activity ?? null}
            result={forecast}
            onRetry={() => setWeatherAttempt((attempt) => attempt + 1)}
            onLocationSaved={() => refresh()}
          />

          {me && (myKit?.outfit ? (
            <div id={`kit-${me.id}`}>
              <SavedKitView outfit={myKit.outfit} savedAt={myKit.outfit_saved_at} day={{ date, activity: day.activity, stop: effectiveStop ?? null }} tripId={id} dayOuting={dayOuting} />
              <TripDayFeedback tripId={id} date={date} kit={myKit.outfit} kitId={myKit.id} savedAt={myKit.outfit_saved_at} />
            </div>
          ) : (
            // Without a row, the Day checklist links to the section itself (#336).
            <section id={planMyKit || hasKit(myKit) ? undefined : `kit-${me.id}`} aria-labelledby="my-kit-heading" className="flex flex-col gap-2.5">
              <h2 id="my-kit-heading" className="text-title font-semibold text-foreground">My kit</h2>
              {planMyKit ? (
                <PlanMyKit dayOuting={dayOuting} />
              ) : (
                // A checklist saved before the day changed stays visible, without asking for more.
                <p className="text-sm text-muted-foreground">
                  {myParticipation === "skipping" ? "You're not taking part this day, so there's no kit to plan."
                    : myParticipation === "not_on_trip" ? "You're not on the trip this day, so there's no kit to plan."
                    : `Nothing to plan for a ${tripActivityLabel(activity!)} day.`}
                </p>
              )}
              {(planMyKit || hasKit(myKit)) && <MemberKitRow tripId={id} date={date} member={me} kit={myKit} editable onSaved={refresh} />}
            </section>
          ))}

          {me && activity === TOUR_ACTIVITY && <DayEquipment tripId={id} gear={data.gear} memberId={me.id} />}

          {activity === TOUR_ACTIVITY && <>
            <DayChecks data={data} date={date} dateLabel={dateLabel} userId={userId} onSaved={refresh} />
            <CrewPreparation data={data} date={date} dateLabel={dateLabel} userId={userId} />
          </>}

          {(crewKits.length > 0 || crewAway.length > 0) && (
            <section aria-labelledby="crew-kits-heading" className="flex flex-col gap-1">
              <h2 id="crew-kits-heading" className={sectionLabelClassName}>{me ? "Crew kits" : "Kits"}</h2>
              {crewKits.length > 0 && <div className="divide-y divide-border border-y border-border">
                {crewKits.map((m) => (
                  <MemberKitRow
                    key={m.id}
                    tripId={id}
                    date={date}
                    member={m}
                    kit={kitFor(m)}
                    fit={fitOf(kitFor(m))}
                    away={participationOf(m) === "participating" ? undefined : `${NOT_TAKING_PART[participationOf(m) as Exclude<TripDayParticipation, "participating">]} this day`}
                    editable={canEditMemberKit(data.trip, m, userId)}
                    onSaved={refresh}
                  />
                ))}
              </div>}
              {/* Someone away this day has no kit to plan, so no row asks for one. */}
              {(["skipping", "not_on_trip"] as const).map((state) => {
                const names = crewAway.filter((m) => participationOf(m) === state).map((m) => m.display_name);
                return names.length > 0 && <p key={state} className="break-words py-2 text-sm text-muted-foreground">{NOT_TAKING_PART[state]} this day: {names.join(", ")}</p>;
              })}
            </section>
          )}

          <ActivityPicker
            tripId={id}
            date={date}
            current={day.activity ?? null}
            suggested={effectiveStop?.activities ?? []}
            onSaved={refresh}
          />

          <CopyDayCard
            tripId={id}
            day={day}
            dayLabel={dateLabel}
            stops={data.stops}
            days={data.days}
            kit={myKit?.outfit ? "outfit" : myKit && myKit.items.length > 0 ? "checklist" : null}
            tourPlan={isOrganizer && activity === TOUR_ACTIVITY ? tourPlan?.objective ?? null : null}
            sources={isOrganizer ? data.conditions?.filter((listing) => listing.date === date).map((listing) => listing.name) ?? null : null}
            onSaved={() => void refresh()}
          />

          <div className="h-24 md:hidden" />
        </>
      )}
    </div>
  );
}

function MissingDayPlan({ tripId, date, dateLabel, canCreate, tripDates, onSaved }: {
  tripId: string; date: string; dateLabel: string; canCreate: boolean; tripDates: string; onSaved: () => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const create = async () => {
    setSaving(true);
    setError(null);
    try {
      await tripRequest(`/api/v1/trips/${tripId}/days/${date}`, "POST");
      await onSaved();
    } catch (err) {
      setError(errorMessage(err));
    } finally {
      setSaving(false);
    }
  };
  return (
    <div>
      <h1 className="text-xl font-semibold text-foreground">{dateLabel}</h1>
      <p className="mt-2 text-sm text-foreground">{canCreate
        ? "This date has no saved day plan. Create one to choose an activity and plan your kit."
        : `This trip no longer includes this date. It now runs ${tripDates}.`}</p>
      {!canCreate && <Link href={`/trips/${tripId}`} className="mt-3 inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-primary">See the trip&apos;s days<ChevronRight className="size-4" /></Link>}
      {error && <p role="alert" className="mt-2 text-sm font-medium text-destructive">Couldn&apos;t create the day plan: {error}</p>}
      {canCreate && <Button type="button" onClick={() => void create()} disabled={saving} aria-busy={saving} className="mt-3">
        {saving ? "Creating day plan…" : "Create day plan"}
      </Button>}
    </div>
  );
}

function WeatherCard({
  tripId,
  date,
  dateLabel,
  stop,
  activity,
  result,
  onRetry,
  onLocationSaved,
}: {
  tripId: string;
  date: string;
  dateLabel: string;
  stop: TripStop | null;
  /** The day's activity: an Alpine day searches ski resorts. */
  activity: string | null;
  result: TripDayForecastResponse | null;
  onRetry: () => void;
  onLocationSaved: () => void;
}) {
  const { temperatureUnit } = useTemperatureUnit();
  const [editing, setEditing] = useState(false);
  // The picked place, while the review of which days use it is open.
  const [reviewing, setReviewing] = useState<TripPlace | null>(null);
  const search = useLocationSearch({ kind: searchKindFor(activity) });
  const reviewFocus = useReturnFocus();

  const hasCoords = typeof stop?.latitude === "number" && Number.isFinite(stop.latitude)
    && typeof stop.longitude === "number" && Number.isFinite(stop.longitude);
  const weather = result?.weather;
  const canRetry = result?.forecast.status === "error" || result?.forecast.status === "partial"
    || result?.forecast.reason === "no_daytime_hours";

  // Which days use the place is chosen in a review: only this day, or every
  // day at its stop. The picked place stays in the editor until it's saved.
  const review = () => {
    const selected = search.selectedLocation;
    if (!selected) return;
    reviewFocus.remember(() => document.getElementById("day-location-change"));
    setReviewing(tripPlaceFrom(selected));
  };

  return (
    <section aria-labelledby="day-weather-heading">
      <h2 id="day-weather-heading" className={cn(sectionLabelClassName, "mb-2")}>Weather</h2>
      <div className="flex items-start gap-3">
        {weather ? (
          <WeatherGlyph kind={inferWeatherKind(weather.tempF, weather.precip)} className="size-8 shrink-0" />
        ) : !hasCoords ? (
          <MapPin className="size-8 shrink-0 text-muted-foreground" aria-hidden />
        ) : result ? (
          <CloudOff className="size-8 shrink-0 text-muted-foreground" aria-hidden />
        ) : (
          <Loader2 className="size-8 shrink-0 animate-spin text-muted-foreground" aria-hidden />
        )}
        <div className="min-w-0 flex-1" role="status" aria-live="polite">
          {weather ? (
            <>
              <p className="text-base font-semibold text-foreground">
                {formatTemperature(weather.tempF, temperatureUnit)} · {weather.wind} mph
              </p>
              <p className="text-sm text-muted-foreground">
                {weather.precip > 0.6
                  ? "wet day · plan a shell"
                  : weather.precip > 0.3
                  ? "showers possible"
                  : "dry"}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">{result?.forecast.message}</p>
              {result?.point && <div className="mt-1"><ForecastPointLine point={result.point} /></div>}
            </>
          ) : hasCoords ? (
            <p className="text-sm text-muted-foreground">
              {result ? result.forecast.message : "Loading forecast…"}
            </p>
          ) : (
            <p className="text-sm text-muted-foreground">
              {stop
                ? "This stop has no coordinates yet."
                : "Set a base location to fetch the forecast."}
            </p>
          )}
        </div>
      </div>
      <div className="mt-3 flex flex-wrap gap-2 pl-11">
        {hasCoords && canRetry && (
          <Button type="button" variant="outline" size="sm" onClick={onRetry}>
            Retry weather
          </Button>
        )}
        {hasCoords ? (
          <Button id="day-location-change" type="button" variant="outline" size="sm" onClick={() => setEditing((v) => !v)}>
            {editing ? "Cancel" : "Change"}
          </Button>
        ) : (
          <Button id="day-location-change" type="button" size="sm" onClick={() => setEditing(true)}>
            Set location
          </Button>
        )}
      </div>
      {editing && (
        <div className="mt-3 border-t border-border pt-3">
          <LocationAutocomplete
            id="day-stop-location"
            placeholder="Search a city or place…"
            location={search.location}
            locationQuery={search.locationQuery}
            suggestions={search.suggestions}
            showSuggestions={search.showSuggestions}
            selectedLocation={search.selectedLocation}
            isSearching={search.isSearching}
            suggestionRef={search.suggestionRef}
            onLocationInputChange={search.handleLocationInputChange}
            onLocationFocus={() =>
              search.suggestions.length > 0 && search.setShowSuggestions(true)
            }
            onSelectLocation={search.handleSelectLocation}
            onDismiss={search.dismiss}
            {...searchStateProps(search)}
          />
          <Button
            type="button"
            onClick={review}
            disabled={!search.selectedLocation}
            className="mt-3"
          >
            Choose days
          </Button>
          <p className="mt-1.5 text-sm text-muted-foreground">
            {stop
              ? `Next, choose ${dateLabel} only or every day at ${stop.name}, and review the dates before saving.`
              : "Next, review the days that will use it before saving."}
          </p>
        </div>
      )}
      {reviewing && (
        <ItineraryChangeSheet
          tripId={tripId}
          change={{ action: "set_day_place", date, place: reviewing }}
          title="Change location"
          description={`${reviewing.name} for ${dateLabel}. Nothing changes until you save.`}
          question={`Which days use ${reviewing.name}?`}
          saveLabel="Save location"
          onSaved={() => {
            search.reset();
            setEditing(false);
            onLocationSaved();
          }}
          onClose={() => setReviewing(null)}
          onCloseAutoFocus={reviewFocus.restore}
        />
      )}
    </section>
  );
}

function ActivityPicker({
  tripId,
  date,
  current,
  suggested,
  onSaved,
}: {
  tripId: string;
  date: string;
  current: string | null;
  suggested: string[];
  /** Reloads the trip; the chips stay disabled until it finishes. */
  onSaved: () => Promise<void>;
}) {
  const [saving, setSaving] = useState(false);
  const [value, setValue] = useState<string | null>(current);
  // Re-sync the optimistic selection whenever the saved activity changes.
  const [prevCurrent, setPrevCurrent] = useState(current);
  if (current !== prevCurrent) {
    setPrevCurrent(current);
    setValue(current);
  }

  const merged = useMemo(() => {
    const set = new Set<string>(TRIP_ACTIVITY_OPTIONS);
    for (const a of suggested) set.add(a);
    if (current && !set.has(current)) set.add(current);
    return Array.from(set);
  }, [suggested, current]);

  // The chips ignore taps from a tap until the save and the reload after it
  // finish. They're aria-disabled, not disabled, so the tapped chip keeps
  // keyboard focus. Saves never overlap, so `current` is still the saved
  // activity if this one fails.
  const setActivity = async (next: string | null) => {
    setValue(next);
    setSaving(true);
    try {
      await tripRequest(`/api/v1/trips/${tripId}/days/${date}`, "PATCH", { activity: next });
      await onSaved();
    } catch (err) {
      setValue(current);
      toast.error("Couldn't save the activity", { description: errorMessage(err) });
    } finally {
      setSaving(false);
    }
  };

  return (
    <section aria-labelledby="day-activity-heading">
      <div className="flex items-center justify-between">
        <h2 id="day-activity-heading" className={sectionLabelClassName}>Activity</h2>
        {saving && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
      </div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {merged.map((a) => {
          const on = value === a;
          const fromStop = suggested.includes(a);
          return (
            <button
              key={a}
              type="button"
              onClick={() => { if (!saving) void setActivity(on ? null : a); }}
              aria-disabled={saving || undefined}
              aria-pressed={on}
              className={cn(chipClassName, savingClassName)}
            >
              {tripActivityLabel(a)}
              {fromStop && !on && <span className="text-muted-foreground">·</span>}
            </button>
          );
        })}
      </div>
      {value === null && (
        <p className="mt-2 text-sm text-muted-foreground">Tap a chip to set this day&apos;s activity.</p>
      )}
    </section>
  );
}

/**
 * One person's kit for the day. Its controls show only to whoever may change
 * it, as the kit API allows: the member, or the organizer for a guest.
 */
function MemberKitRow({
  tripId,
  date,
  member,
  kit,
  fit = [],
  away,
  editable,
  onSaved,
}: {
  tripId: string;
  date: string;
  member: TripMember;
  kit: TripMemberDayKit | undefined;
  /** Where a saved outfit doesn't fit the day: another place, date or activity. */
  fit?: string[];
  /** Why someone with a kit isn't on the day, so the kit doesn't read as attendance (#334). */
  away?: string;
  editable: boolean;
  /** Reloads the trip; the row's controls stay disabled until it finishes. */
  onSaved: () => Promise<void>;
}) {
  if (kit?.outfit || !editable) return <MemberKitSummary member={member} kit={kit} fit={fit} away={away} />;
  return <EditableMemberKitRow tripId={tripId} date={date} member={member} kit={kit} away={away} onSaved={onSaved} />;
}

/** Someone else's kit, read-only: their saved outfit, or their checklist. */
/**
 * My kit without a saved outfit (#335): Plan my layers opens Gear up on the
 * day's outing and saves its layers back here, or, when the server says
 * layers can't be planned for the day, why not. The checklist below stays
 * the way to plan it by hand.
 */
function PlanMyKit({ dayOuting }: { dayOuting: ReturnType<typeof useTripDayOuting> }) {
  const { outing, error, loading, retry } = dayOuting;
  if (loading) return <p className="text-sm text-muted-foreground">No outfit saved for this day.</p>;
  if (error || !outing) {
    return (
      <div className="flex flex-col items-start gap-1 text-sm">
        <p className="text-muted-foreground">No outfit saved for this day. Couldn&apos;t check whether Gear up can plan it: {error}</p>
        <Button type="button" variant="outline" size="sm" onClick={retry}>Try again</Button>
        <p className="text-muted-foreground">Or mark what you&apos;ll bring below.</p>
      </div>
    );
  }
  if (outing.status !== "ready") return <p className="text-sm text-muted-foreground">No outfit saved for this day. {outing.message}</p>;
  return (
    <div className="flex flex-col items-start gap-2">
      <p className="text-sm text-muted-foreground">
        No outfit saved for this day. Plan my layers gets them in Gear up for this day&apos;s plan and saves them here, or mark what you&apos;ll bring below.
      </p>
      <PlanMyLayersButton day={outing} variant="outline" />
    </div>
  );
}

function MemberKitSummary({ member, kit, fit, away }: { member: TripMember; kit: TripMemberDayKit | undefined; fit: string[]; away?: string }) {
  const outfit = kit?.outfit;
  const wear = outfit ? kitWear(outfit)[0]?.wear : undefined;
  const worn = wear
    ? Object.values(wear).reduce((count, layers) => count + layers.base.length + (layers.mid?.length ?? 0) + layers.outer.length, 0)
    : 0;
  return (
    // The Day checklist links here (#336).
    <div id={`kit-${member.id}`} className="py-3">
      <div className="flex flex-wrap items-center gap-3">
        <MemberAvatar name={member.display_name} size={28} state={member.role === "organizer" ? "self" : "default"} />
        <div className="min-w-32 flex-1">
          <p className="break-words text-sm font-medium text-foreground">{member.display_name}</p>
          {away && <p className="text-sm text-muted-foreground">{away}</p>}
          <p className="text-sm text-muted-foreground">
            {outfit
              ? `Outfit saved · ${kitAdvice(outfit).kind === "personalized" ? "Personalized" : "General guide"} · ${worn} ${worn === 1 ? "item" : "items"}`
              : !kit || kit.items.length === 0
              ? "Not started"
              : `Checklist · ${sentenceCase(kit.effort)} · ${kit.items.map(sentenceCase).join(", ")}`}
          </p>
          {fit.map((note) => <p key={note} className="text-sm text-foreground">{note}</p>)}
        </div>
        {kit && !outfit && kit.state !== "ok" && (
          <Badge size="sm" variant="warning">{KIT_FLAG_LABEL[kit.state]}</Badge>
        )}
      </div>
    </div>
  );
}

function EditableMemberKitRow({
  tripId,
  date,
  member,
  kit,
  away,
  onSaved,
}: {
  tripId: string;
  date: string;
  member: TripMember;
  kit: TripMemberDayKit | undefined;
  away?: string;
  onSaved: () => Promise<void>;
}) {
  const [effort, setEffort] = useState<TripEffort>(kit?.effort ?? "steady");
  const [items, setItems] = useState<string[]>(kit?.items ?? []);
  const [state, setState] = useState<TripKitState>(kit?.state ?? "ok");
  const [saving, setSaving] = useState(false);
  // Re-sync the optimistic edits whenever the saved kit changes.
  const [prevKit, setPrevKit] = useState(kit);
  if (kit !== prevKit) {
    setPrevKit(kit);
    setEffort(kit?.effort ?? "steady");
    setItems(kit?.items ?? []);
    setState(kit?.state ?? "ok");
  }

  // The row's controls ignore taps from a tap until the save and the reload
  // after it finish, aria-disabled like the activity chips. Saves never
  // overlap, so `kit` is still the saved kit if this one fails.
  const persist = async (next: {
    effort?: TripEffort;
    items?: string[];
    state?: TripKitState;
  }) => {
    setSaving(true);
    try {
      const body = {
        effort: next.effort ?? effort,
        items: next.items ?? items,
        state: next.state ?? state,
        note: kit?.note ?? null,
      };
      await tripRequest(`/api/v1/trips/${tripId}/days/${date}/kits/${member.id}`, "PUT", body);
      await onSaved();
    } catch (err) {
      // Show the saved kit again rather than an edit that didn't stick.
      setEffort(kit?.effort ?? "steady");
      setItems(kit?.items ?? []);
      setState(kit?.state ?? "ok");
      // Not "<name>'s kit": the organizer's display name is "You".
      toast.error("Couldn't save the kit change", { description: errorMessage(err) });
    } finally {
      setSaving(false);
    }
  };

  const toggleItem = (slot: string) => {
    const next = items.includes(slot) ? items.filter((x) => x !== slot) : [...items, slot];
    setItems(next);
    persist({ items: next });
  };

  return (
    // The Day checklist links here (#336). The organizer edits their own kit
    // and each guest's, so each set of controls is named for whose it is (#337).
    <div id={`kit-${member.id}`} role="group" aria-label={`${possessive(member.display_name)} kit`} className="py-3">
      <div className="flex flex-wrap items-center gap-3">
        <MemberAvatar
          name={member.display_name}
          size={28}
          state={member.role === "organizer" ? "self" : "default"}
        />
        <div className="min-w-32 flex-1">
          <p className="break-words text-sm font-medium text-foreground">{member.display_name}</p>
          {away && <p className="text-sm text-muted-foreground">{away}</p>}
          <p className="text-sm text-muted-foreground">
            {state === "warn"
              ? "thin — borrow a layer?"
              : items.length === 0
              ? "Not started"
              : `${items.length} ${items.length === 1 ? "layer" : "layers"} picked`}
          </p>
        </div>
        <div
          role="group"
          aria-label={`Effort for ${member.display_name}`}
          className={cn(segmentedGroupClassName, "grid-cols-3")}
        >
          {EFFORT_OPTIONS.map((opt) => (
            <button
              key={opt}
              type="button"
              onClick={() => {
                if (saving) return;
                setEffort(opt);
                persist({ effort: opt });
              }}
              aria-disabled={saving || undefined}
              aria-pressed={effort === opt}
              className={cn(segmentedItemClassName, savingClassName)}
            >
              {sentenceCase(opt)}
            </button>
          ))}
        </div>
        {saving && <Loader2 className="size-3.5 animate-spin text-muted-foreground" />}
      </div>
      <div className="mt-2.5 flex flex-wrap gap-1">
        {KIT_SLOTS.map((slot) => {
          const on = items.includes(slot);
          return (
            <button
              key={slot}
              type="button"
              onClick={() => { if (!saving) toggleItem(slot); }}
              aria-disabled={saving || undefined}
              aria-pressed={on}
              className={cn(chipClassName, savingClassName)}
            >
              <GarmentGlyph kind={slot} />
              {sentenceCase(slot)}
            </button>
          );
        })}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <Badge size="sm" variant={state === "ok" ? "neutral" : "warning"}>
          {state !== "ok" ? KIT_FLAG_LABEL[state] : items.length ? "Checklist" : "Not started"}
        </Badge>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => {
            if (saving) return;
            const next: TripKitState = state === "warn" ? "ok" : "warn";
            setState(next);
            persist({ state: next });
          }}
          aria-disabled={saving || undefined}
          className={savingClassName}
        >
          {state === "warn" ? "Clear needs help" : "Flag needs help"}
        </Button>
      </div>
    </div>
  );
}
