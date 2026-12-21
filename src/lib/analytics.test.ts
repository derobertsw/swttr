import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CaptureResult } from "posthog-js";

const { init, isNativePlatform } = vi.hoisted(() => ({
  init: vi.fn(),
  isNativePlatform: vi.fn(() => false),
}));
vi.mock("posthog-js", () => ({ default: { init } }));
vi.mock("@capacitor/core", () => ({ Capacitor: { isNativePlatform } }));

import {
  ANALYTICS_CONFIG,
  initAnalytics,
  isAnalyticsAllowed,
  redactPath,
  scrubEvent,
  stripUrlDetails,
} from "./analytics";

describe("stripUrlDetails", () => {
  it("drops search parameters and hashes from URLs", () => {
    expect(stripUrlDetails("https://swttr.app/?lat=44.27&lon=-71.3#results")).toBe("https://swttr.app/");
    expect(stripUrlDetails("https://swttr.app/trips/abc/days/2026-12-20?q=Pinkham")).toBe(
      "https://swttr.app/trips/abc/days/2026-12-20",
    );
  });

  it("strips paths the same way", () => {
    expect(stripUrlDetails("/trips?lat=1#map")).toBe("/trips");
  });

  it("leaves values that are not URLs or paths alone", () => {
    expect(stripUrlDetails("Chrome")).toBe("Chrome");
    expect(stripUrlDetails("$direct")).toBe("$direct");
  });

  it("redacts invitation tokens from URLs and paths", () => {
    expect(stripUrlDetails("https://swttr.app/trips/invite/abc123secret?x=1")).toBe(
      "https://swttr.app/trips/invite/[token]",
    );
    expect(stripUrlDetails("/trips/invite/abc123secret")).toBe("/trips/invite/[token]");
    expect(stripUrlDetails("/trips/invite/abc123secret/")).toBe("/trips/invite/[token]/");
  });
});

describe("redactPath", () => {
  it("only touches invitation paths", () => {
    expect(redactPath("/trips/invite/abc")).toBe("/trips/invite/[token]");
    expect(redactPath("/trips/3f1c/days/2026-12-20")).toBe("/trips/3f1c/days/2026-12-20");
    expect(redactPath("/trips/invite")).toBe("/trips/invite");
  });
});

describe("scrubEvent", () => {
  it("strips URLs in event, $set and $set_once properties", () => {
    const event = {
      uuid: "1",
      event: "$pageview",
      properties: {
        $current_url: "https://swttr.app/?lat=44.27&lon=-71.3",
        $referrer: "https://www.google.com/search?q=what+to+wear",
        $pathname: "/",
        $prev_pageview_pathname: "/trips/invite/abc123secret",
        $screen_height: 800,
      },
      $set: { $current_url: "https://swttr.app/?lat=1" },
      $set_once: { $initial_current_url: "https://swttr.app/wardrobe?item=2" },
    } as unknown as CaptureResult;

    const scrubbed = scrubEvent(event);

    expect(scrubbed?.properties).toEqual({
      $current_url: "https://swttr.app/",
      $referrer: "https://www.google.com/search",
      $pathname: "/",
      $prev_pageview_pathname: "/trips/invite/[token]",
      $screen_height: 800,
    });
    expect(scrubbed?.$set).toEqual({ $current_url: "https://swttr.app/" });
    expect(scrubbed?.$set_once).toEqual({ $initial_current_url: "https://swttr.app/wardrobe" });
  });

  it("passes a dropped event through", () => {
    expect(scrubEvent(null)).toBeNull();
  });
});

describe("isAnalyticsAllowed", () => {
  it("allows ordinary browsers", () => {
    expect(isAnalyticsAllowed("Mozilla/5.0 (Macintosh) Safari/605.1.15", false)).toBe(true);
  });

  it("blocks the iPhone and Mac app shells", () => {
    expect(isAnalyticsAllowed("Mozilla/5.0 (iPhone) SWTTRNativeTabs", false)).toBe(false);
    expect(isAnalyticsAllowed("Mozilla/5.0 (Macintosh) SWTTRNativeMac/1", false)).toBe(false);
    expect(isAnalyticsAllowed("Mozilla/5.0 (iPhone)", true)).toBe(false);
  });
});

describe("initAnalytics", () => {
  beforeEach(() => {
    init.mockClear();
    isNativePlatform.mockReturnValue(false);
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "https://us.i.posthog.com");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("starts anonymous page-view analytics when configured", async () => {
    await expect(initAnalytics()).resolves.toBe(true);

    expect(init).toHaveBeenCalledWith("phc_test", {
      ...ANALYTICS_CONFIG,
      api_host: "https://us.i.posthog.com",
      before_send: scrubEvent,
    });
    const config = init.mock.calls[0][1];
    expect(config).toMatchObject({
      autocapture: false,
      disable_session_recording: true,
      persistence: "localStorage",
      person_profiles: "never",
      respect_dnt: true,
    });
  });

  it("stays off without a key or host", async () => {
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "");
    await expect(initAnalytics()).resolves.toBe(false);
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_KEY", "phc_test");
    vi.stubEnv("NEXT_PUBLIC_POSTHOG_HOST", "");
    await expect(initAnalytics()).resolves.toBe(false);
    expect(init).not.toHaveBeenCalled();
  });

  it("stays off in the native app shells", async () => {
    isNativePlatform.mockReturnValue(true);
    await expect(initAnalytics()).resolves.toBe(false);
    expect(init).not.toHaveBeenCalled();
  });
});
