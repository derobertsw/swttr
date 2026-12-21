import { initAnalytics } from "@/lib/analytics";

// Analytics must never break the app; a failed load just means no page views.
initAnalytics().catch(() => {});
