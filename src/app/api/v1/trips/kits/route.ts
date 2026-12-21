import { NextRequest, NextResponse } from "next/server";
import { jsonError, requireUser } from "@/lib/api";
import { tripActivityFromRecommendationKey } from "@/lib/trip-activities";
import { destinationToday, kitChanges, kitsToSave, parseSaveKitRequest, tripDestination, tripEffort } from "@/lib/trip-saved-kits";
import { isTripDayOuting, tripDayChanges, tripDayPlannedFor } from "@/lib/trip-day-outing";
import { assertCanAccessTrip, classifyTripStatus, loadTripFull, TripAccessUnavailable } from "@/lib/trips";
import { withResortPoint } from "@/lib/locations/resort-places";
import type { SaveKitConflict, SaveKitResponse } from "@/types/savedKit";

/** Generous for a seven-day plan or one outfit with two phases; anything bigger isn't one. */
const MAX_BODY_LENGTH = 200_000;

/**
 * Save to trip (#170): saves an outing's outfit, or each day of a multi-day
 * plan that has layers, as the signed-in member's kit for the trip day it's
 * for, on an existing trip or a new one made from the outing. A day that
 * already has a kit stops the save with a 409 listing it, until the request
 * names it in `replace`. A retry with the same `save_id` and body returns
 * the first answer. With `trip_day`, the layers were planned from that trip
 * day (#335): a change to it since is a 409 with `code: "day_changed"`,
 * saving nothing, until the save is sent without it. See
 * docs/trip-saved-kits.md.
 */
export async function POST(request: NextRequest) {
  const auth = await requireUser();
  if (auth instanceof NextResponse) return auth;
  const { supabase, userId } = auth;

  const raw = await request.text();
  if (raw.length > MAX_BODY_LENGTH) return jsonError("This outfit is too large to save.", 413);
  let body: unknown = null;
  try { body = JSON.parse(raw); } catch { /* reported below */ }
  const input = parseSaveKitRequest(body);
  if (typeof input === "string") return jsonError(input, 400);

  const { source } = input;
  const planned = kitsToSave(source);
  if (!planned) return jsonError("Couldn't tell the date at this place. Get layers for a later time there, then save.", 400);
  if (input.tripDay) {
    const { date } = input.tripDay;
    if (input.newTripName !== undefined || planned.kits.length !== 1 || planned.kits[0].date !== date
      || !isTripDayOuting(source.outing, input.tripDay.planned)) {
      return jsonError("These layers aren't for that trip day. Plan them from the day again.", 422);
    }
    // A retry of a save that already went through gets its first answer from
    // save_trip_kits, which checks it's the same save, however the day changed since.
    const { data: receipt } = await supabase.from("trip_kit_saves").select("save_id")
      .eq("save_id", input.saveId).eq("user_id", userId).maybeSingle();
    if (!receipt) {
      let trip;
      try { trip = await assertCanAccessTrip(supabase, input.tripId, userId); }
      catch (error) {
        if (error instanceof TripAccessUnavailable) return jsonError("Couldn't check the trip. Retry with the same save.", 503);
        throw error;
      }
      if (!trip) return jsonError("Trip not found. It may have been deleted, or you're no longer on it.", 404);
      let full;
      try { full = await loadTripFull(supabase, trip); }
      catch { return jsonError("Couldn't save to the trip. Retry with the same save.", 500); }
      const current = full && tripDayPlannedFor(full, userId, date);
      const changes = tripDayChanges(input.tripDay.planned, current?.planned ?? null, current?.stopName ?? null);
      // Nothing is saved; sent without `trip_day`, the same save attaches these layers anyway.
      if (changes.length > 0) {
        return NextResponse.json({ error: "This day changed while you were planning.", code: "day_changed", changes }, { status: 409 });
      }
    }
  }

  const { outing } = source;
  const activity = tripActivityFromRecommendationKey(outing.activity);
  const effort = tripEffort(outing.exertion);
  const days = planned.kits.map(({ date, kit }) => ({ date, effort, activity, outfit: kit }));
  // A resort keeps its catalog point, elevation and label on the new trip's stop (#7);
  // one the catalog no longer has is saved as a general place.
  const place = tripDestination(outing.place);
  const destination = (outing.place.kind === "resort" && withResortPoint({ ...place, resort_id: outing.place.resortId })) || place;
  const newTrip = input.newTripName === undefined ? null : {
    name: input.newTripName,
    start_date: planned.startDate,
    end_date: planned.endDate,
    // Today where the trip is, not on the server's clock.
    status: classifyTripStatus(planned.startDate, planned.endDate, destinationToday(source)),
    destination,
    activity,
  };

  const { data, error } = await supabase.rpc("save_trip_kits", {
    p_save_id: input.saveId,
    p_user_id: userId,
    p_trip_id: input.tripId,
    p_new_trip: newTrip,
    p_days: days,
    p_replace: input.replace,
  });
  if (error || !data) {
    switch (error?.code) {
      case "P0002": return jsonError("Trip not found. It may have been deleted, or you're no longer on it.", 404);
      case "22008": return jsonError("That trip doesn't include this outing's date.", 422);
      // The save's or new trip's identity is already used for something else.
      case "42501":
      case "22023": return NextResponse.json({ error: "This save can't be repeated. Start it again.", code: "identity" }, { status: 409 });
      default: return jsonError("Couldn't save to the trip. Retry with the same save.", 500);
    }
  }

  const result = data as SaveKitResponse;
  if (result.status === "conflict") {
    const conflicts: SaveKitConflict[] = result.conflicts.map((conflict) => {
      const next = planned.kits.find((kit) => kit.date === conflict.date)?.kit;
      return { ...conflict, changes: next ? kitChanges(conflict.kit, next) : null };
    });
    return NextResponse.json(
      { error: conflicts.length === 1 ? "You already have a kit for that day." : "You already have kits for those days.", ...result, conflicts },
      { status: 409 }
    );
  }
  return NextResponse.json(result, { status: result.created && !result.replayed ? 201 : 200 });
}
