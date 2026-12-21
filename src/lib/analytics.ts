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
  person_profiles: "never",
  respect_dnt: true,
} satisfies Partial<PostHogConfig>;

/** Invite links carry a bearer token in the path; it must never leave the app. */
export function redactPath(path: string): string {
  return path.replace(/^\/trips\/invite\/[^/]+/, "/trips/invite/[token]");
}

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

function scrubProperties(properties: Record<string, unknown> | undefined) {
  if (!properties) return;
  for (const [key, value] of Object.entries(properties)) {
    if (typeof value === "string") properties[key] = stripUrlDetails(value);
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

export async function initAnalytics(): Promise<boolean> {
  const key = process.env.NEXT_PUBLIC_POSTHOG_KEY;
  const host = process.env.NEXT_PUBLIC_POSTHOG_HOST;
  if (!key || !host) return false;
  if (!isAnalyticsAllowed(navigator.userAgent, Capacitor.isNativePlatform())) return false;

  const { default: posthog } = await import("posthog-js");
  posthog.init(key, { ...ANALYTICS_CONFIG, api_host: host, before_send: scrubEvent });
  return true;
}
