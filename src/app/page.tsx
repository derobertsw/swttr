"use client";

import { Suspense } from "react";
import PageLayout from "@/components/PageLayout";
import LayerDisplay from "@/components/LayerDisplay";
import { GearUpForm } from "@/components/GearUpForm";
import { searchStateProps } from "@/components/LocationAutocomplete";
import MultiDayPlanDisplay from "@/components/MultiDayPlanDisplay";
import { useItemMappings } from "@/hooks/useItemMappings";
import { formatLocationName } from "@/hooks/useLocationSearch";
import { useGearUp } from "@/hooks/useGearUp";
import { OUTING_VIEW_HEADING_IDS } from "@/hooks/useOutingViewFocus";
import { layerDisplayAdvice } from "@/lib/gearUp";
import { useUserId } from "@/hooks/useUserId";
import { gearUpTools } from "@/lib/webmcp/tools";
import { useWebMCPTools } from "@/hooks/useWebMCPTools";
import { Skeleton } from "@/components/ui/skeleton";
import { OutingRequestNotice } from "@/components/OutingRequestNotice";
import { SaveToTrip } from "@/components/trips/SaveToTrip";
import { GearUpFeedback } from "@/components/OutingFeedback";
import { resultFeedbackKey } from "@/lib/outing-feedback";
import { TripDayBar } from "@/components/trips/TripDayGearUp";
import { isTripDayResult, planTripDayAgain } from "@/lib/trip-day-gear-up";

/** Connect outing inputs, including XC context, to recommendations and saved kits. */
const HomeContent = () => {
  const userId = useUserId();
  const {
    activity,
    setActivity,
    activityInitializing,
    exertion,
    setExertion,
    xcContext,
    setXCContext,
    result,
    inputMode,
    setInputMode,
    date,
    setDate,
    time,
    setTime,
    durationDays,
    setDurationDays,
    loading,
    request,
    showFieldErrors,
    startDateError,
    locationStatus,
    formRef,
    locationSearch,
    handleUseMyLocation,
    cancelLocating,
    handleSubmit,
    handleWeatherChange,
    handleActivityChange,
    handleRetry,
    handleRetryUpdate,
    showPlanForm,
    editOuting,
    resetToInitialState,
    planTab,
    accountChanging,
    opensSave,
    saveTripId,
    tripDay,
    planTripDay,
    leaveTripDay,
    reportDisplayedLayers,
    handleLayerEdit,
    submitOuting,
    getCurrentOuting,
  } = useGearUp();

  useWebMCPTools(gearUpTools({ signedIn: Boolean(userId), submitOuting, getCurrentOuting }), userId ?? "signed-out");

  const { itemMappings } = useItemMappings();

  // For the moment the page starts over for another account, nothing of the last one's shows.
  if (accountChanging) return <HomeLoading />;

  return (
    <PageLayout onLogoClick={resetToInitialState} chromeVariant="compact">
      <div
        key={result ? "results" : "form"}
        className="flex w-full flex-col items-center gap-6 animate-in fade-in duration-300 sm:gap-7"
      >
        {result && <h1 id={OUTING_VIEW_HEADING_IDS.results} tabIndex={-1} className="sr-only">Gear up</h1>}
        {tripDay && (
          <TripDayBar tripDay={tripDay} shown={result?.outing ?? null} onPlanAgain={() => planTripDay(tripDay)} onLeave={leaveTripDay} />
        )}
        {(result || (request.status === "error" && !request.field)) && (
          <OutingRequestNotice request={request} shownOuting={result?.outing} onRetry={handleRetryUpdate} />
        )}
        {!result ? (
          <>
            <div className="flex w-full max-w-md flex-col gap-1 lg:max-w-none">
              <h1 id={OUTING_VIEW_HEADING_IDS.form} tabIndex={-1} className="text-title font-semibold text-foreground md:text-title-lg">What should I wear?</h1>
              <p className="text-base text-muted-foreground">Layer advice for your activity and conditions.</p>
            </div>
            <GearUpForm
              formRef={formRef}
              activity={activity}
              onActivityChange={setActivity}
              activityInitializing={activityInitializing}
              exertion={exertion}
              onExertionChange={setExertion}
              xcContext={xcContext}
              onXCContextChange={setXCContext}
              location={locationSearch.location}
              locationQuery={locationSearch.locationQuery}
              suggestions={locationSearch.suggestions}
              showSuggestions={locationSearch.showSuggestions}
              selectedLocation={locationSearch.selectedLocation}
              isSearching={locationSearch.isSearching}
              suggestionRef={locationSearch.suggestionRef}
              onLocationInputChange={locationSearch.handleLocationInputChange}
              onLocationFocus={() => locationSearch.suggestions.length > 0 && locationSearch.setShowSuggestions(true)}
              onSelectLocation={locationSearch.handleSelectLocation}
              onDismissSuggestions={locationSearch.dismiss}
              searchState={searchStateProps(locationSearch)}
              locationStatus={locationStatus}
              onUseMyLocation={() => void handleUseMyLocation()}
              onCancelLocating={cancelLocating}
              inputMode={inputMode}
              onInputModeChange={setInputMode}
              date={date}
              onDateChange={setDate}
              time={time}
              onTimeChange={setTime}
              durationDays={durationDays}
              onDurationDaysChange={setDurationDays}
              showFieldErrors={showFieldErrors}
              startDateError={startDateError}
              loading={loading}
              onSubmit={() => void handleSubmit()}
            />
          </>
        ) : result.kind === "plan" ? (
          <MultiDayPlanDisplay
            plan={result.plan}
            outing={result.outing}
            activity={result.outing.activity}
            place={formatLocationName(result.outing.place)}
            itemMappings={itemMappings}
            initialTab={planTab}
            onReset={showPlanForm}
            saveToTrip={(plan) => <SaveToTrip plan={plan} defaultOpen={opensSave} defaultTripId={saveTripId} />}
          />
        ) : (
          // Everything shown comes from the result, so it stays tied to the
          // outing it was requested for while a change loads or fails.
          <LayerDisplay
            onLayerEdit={handleLayerEdit}
            onDisplayedLayers={(layers) => reportDisplayedLayers(result, layers)}
            outing={result.outing}
            activity={result.outing.activity}
            exertion={result.outing.exertion}
            {...layerDisplayAdvice(result.advice)}
            temperature={result.weather.temperature}
            windspeed={result.weather.windSpeed}
            precipitation={result.weather.precipitation}
            precipitationType={result.weather.precipitationType}
            weatherContext={result.weather.context}
            itemMappings={itemMappings}
            onReset={editOuting}
            onRetry={() => void handleRetry()}
            onWeatherChange={handleWeatherChange}
            onActivityChange={handleActivityChange}
            weatherLoading={loading}
            // Back from signing in to save, the resumed outing's results open it
            // as they appear; to update a saved kit, it picks the kit's trip.
            // Planned from a trip day, it saves to that day (#335).
            saveToTrip={(outfit) => (
              <SaveToTrip
                outfit={outfit}
                defaultOpen={opensSave}
                defaultTripId={saveTripId}
                tripDay={tripDay && isTripDayResult(tripDay, result.outing) ? tripDay : null}
                onPlanDayAgain={() => tripDay ? planTripDayAgain(tripDay.context, planTripDay) : Promise.resolve(null)}
                onSavedToDay={leaveTripDay}
              />
            )}
            // How did it go? (#8) on an outing for now, for an account: it's
            // underway once the layers show. A later outing is asked about on
            // its trip day once it's saved there.
            feedback={(outfit) => userId && outfit && result.outing.when.mode === "now" ? (
              <GearUpFeedback key={resultFeedbackKey(result)} outfit={outfit} sensitivity={result.sensitivity} />
            ) : null}
          />
        )}
      </div>
    </PageLayout>
  );
};

const HomeLoading = () => (
  <PageLayout chromeVariant="compact">
    {/* The form's shape: one column, or from lg the activities beside where and when. */}
    <div className="flex w-full max-w-md flex-col gap-6 lg:max-w-none">
      <Skeleton className="h-9 w-3/4 rounded-control lg:w-80" />
      <div className="flex flex-col gap-6 lg:grid lg:grid-cols-2 lg:gap-x-8 xl:grid-cols-12 xl:gap-x-12">
        <div className="grid grid-cols-2 gap-2 min-[400px]:grid-cols-3 xl:col-span-7">
          {Array.from({ length: 6 }, (_, index) => (
            <Skeleton key={index} className="h-18 rounded-control" />
          ))}
        </div>
        <div className="hidden flex-col gap-6 lg:flex xl:col-span-5">
          <Skeleton className="h-18 rounded-control" />
          <Skeleton className="h-18 rounded-control" />
        </div>
      </div>
    </div>
  </PageLayout>
);

const Home = () => {
  return (
    <Suspense fallback={<HomeLoading />}>
      <HomeContent />
    </Suspense>
  );
};

export default Home;
