import { Capacitor } from "@capacitor/core";
import type { CaptureResult, PostHogConfig } from "posthog-js";
import { detectNativeShell } from "@/lib/native-shell";

/**
 * Anonymous page-view analytics only. Anything beyond page views, or linking
 * events to an account, needs a privacy policy update first.
 */
export const ANALYTICS_CONFIG = {
  defaults: "2026-08-30",
  capture_pageview: "history_change",
  capture_pageleave: true,
  autocapture: false,
  rageclick: false,
  capture_dead_clicks: false,
  capture_heatmaps: false,
  capture_exceptions: false,
  capture_performance: false,
  disable_session_recording: true,
  disable_surveys: true,
  disable_product_tours: true,
  disable_conversations: true,
  disable_web_experiments: true,
  advanced_disable_flags: true,
  disable_external_dependency_loading: true,
  disable_capture_url_hashes: true,
  persistence: "localStorage",
  save_campaign_params: false,
  person_profiles: "never",
  respect_dnt: true,
} satisfies Partial<PostHogConfig>;

const STATIC_TRIP_ROUTES = new Set(["invite", "new", "saved"]);

/**
 * Report trip pages by route, never by trip: an ID or saved date would tie
 * visits to someone's itinerary, and invite links carry a bearer token.
 */
export function redactPath(path: string): string {
  const parts = path.split("/");
  if (parts[1] !== "trips" || !parts[2]) return path;
  if (parts[2] === "invite") {
    if (parts[3]) parts[3] = "[token]";
  } else if (!STATIC_TRIP_ROUTES.has(parts[2])) {
    parts[2] = "[id]";
    if (parts[3] === "days" && parts[4]) parts[4] = "[date]";
  }
  return parts.join("/");
}

// Campaign tags are copied out of the URL into their own properties, so URL
// stripping alone doesn't remove them. Mirrors posthog-js's campaign list.
// Campaign tags, plus ph_keyword: the search term PostHog reads from a search engine referrer.
const CAMPAIGN_KEY =
  /^(\$initial_)?(ph_keyword|utm_\w+|gad_source|mc_cid|gclid|gclsrc|dclid|gbraid|wbraid|fbclid|msclkid|twclid|li_fat_id|igshid|ttclid|rdt_cid|epik|qclid|sccid|oppref|bfcid|irclid|_kx)$/i;

/** Keep only origin and path: query strings can carry weather coordinates. */
export function stripUrlDetails(value: string): string {
  if (value.startsWith("/")) return redactPath(value.split(/[?#]/)[0]);
  if (!/^https?:\/\//i.test(value)) return value;
  try {
    const url = new URL(value);
    return `${url.origin}${redactPath(url.pathname)}`;
  } catch {
    return value;
  }
}

// $referrer and $initial_referrer: the privacy page promises the referring site, not the page.
const REFERRER_KEY = /referrer$/i;

function referringSite(value: string): string {
  if (!/^https?:\/\//i.test(value)) return value;
  try {
    return new URL(value).origin;
  } catch {
    return value;
  }
}

function scrubProperties(properties: Record<string, unknown> | undefined) {
  if (!properties) return;
  for (const [key, value] of Object.entries(properties)) {
    if (CAMPAIGN_KEY.test(key)) delete properties[key];
    else if (typeof value === "string")
      properties[key] = REFERRER_KEY.test(key) ? referringSite(value) : stripUrlDetails(value);
  }
}

export function scrubEvent(event: CaptureResult | null): CaptureResult | null {
  if (!event) return event;
  scrubProperties(event.properties);
  scrubProperties(event.$set);
  scrubProperties(event.$set_once);
  return event;
}

/** The iPhone and Mac apps stay out until their App Store privacy labels declare analytics. */
export function isAnalyticsAllowed(userAgent: string, isNativePlatform: boolean): boolean {
  return !isNativePlatform && detectNativeShell(userAgent) === null;
}

/** Without local storage PostHog falls back to cookies, which the privacy policy rules out. */
function storageWorks(storage: () => Storage): boolean {
  try {
    const probe = "__swttr_analytics_probe__";
    // Same check PostHog makes: a write that can't be read back counts as unavailable.
    storage().setItem(probe, probe);
    const readable = storage().getItem(probe) === probe;
    storage().removeItem(probe);
    return readable;
  } catch {
    return false;
  }
}

/**
 * PostHog falls back to cookies if local storage fails, and keeps session data in a
 * second store that falls back to cookies if session storage fails. Memory mode uses
 * one in-memory store for both.
 */
function storageAvailable(): boolean {
  return storageWorks(() => window.localStorage) && storageWorks(() => window.sessionStorage);
}

export async function initAnalytics(): Promise<boolean> {
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST;
  if (!key || !host) return false;
  if (!isAnalyticsAllowed(navigator.userAgent, Capacitor.isNativePlatform())) return false;

  const { default: posthog } = await import("posthog-js");
  posthog.init(key, {
    ...ANALYTICS_CONFIG,
    persistence: storageAvailable() ? ANALYTICS_CONFIG.persistence : "memory",
    api_host: host,
    before_send: scrubEvent,
  });
  return true;
}
