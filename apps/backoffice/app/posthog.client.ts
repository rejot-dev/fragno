import type { CaptureResult, PostHog } from "posthog-js";

import type { SignedInAnalyticsConsent } from "@/analytics-consent";

function redactAnalyticsValue(value: unknown, key: string): unknown {
  const property = key.replace(/^\$/, "");
  // The SDK can derive attribution properties from a URL independently of save_campaign_params.
  if (
    /(?:^|_)(?:utm_.+|(?:g|fb|ms|tw|tt)clid|mc_[ce]id|search_(?:engine|keyword))$/.test(property)
  ) {
    return undefined;
  }

  if (typeof value === "string") {
    const referrer = /(?:^|_)referrer$/.test(property);
    const frameUrl = property === "filename" || property === "abs_path";
    const pageUrl = /(?:^|_)url$/.test(property) || property === "href";
    if (referrer || pageUrl || frameUrl) {
      if (value === "") {
        return value;
      }
      // Preserve relative and virtual source filenames for stack-trace symbolication.
      if (frameUrl && !/^https?:\/\//i.test(value)) {
        return value.split(/[?#]/, 1)[0];
      }
      try {
        const url = referrer ? new URL(value) : new URL(value, window.location.origin);
        if (url.protocol !== "https:" && url.protocol !== "http:") {
          return undefined;
        }
        return referrer ? url.origin : `${url.origin}${url.pathname}`;
      } catch {
        return undefined;
      }
    }
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactAnalyticsValue(item, ""));
  }
  if (value !== null && typeof value === "object") {
    const prototype = Object.getPrototypeOf(value);
    if (prototype === Object.prototype || prototype === null) {
      const properties = value as Record<string, unknown>;
      return Object.fromEntries(
        Object.entries(properties).map(([name, item]) => [name, redactAnalyticsValue(item, name)]),
      );
    }
  }
  return value;
}

function redactAnalyticsEvent(event: CaptureResult | null): CaptureResult | null {
  if (!event) {
    return null;
  }
  try {
    // Initial/person/session URLs may survive navigation in SDK persistence, so scrub the whole payload.
    return redactAnalyticsValue(event, "") as CaptureResult;
  } catch {
    console.warn("PostHog event dropped: URL redaction failed.");
    return null;
  }
}

/**
 * Whether PostHog stored its identity in this browser on an earlier visit, which only consent lets
 * it do. The SDK must start from that storage to keep the identity: started in memory, it makes a
 * new device and session ID, and moving to storage later saves those over the stored ones.
 */
function hasStoredIdentity(projectToken: string): boolean {
  // The SDK's own name for its storage entry and cookie.
  const name = `ph_${projectToken}_posthog`;
  try {
    return (
      window.localStorage.getItem(name) !== null ||
      document.cookie.split("; ").some((cookie) => cookie.startsWith(`${name}=`))
    );
  } catch {
    // Storage can be blocked outright; then there is nothing to keep.
    return false;
  }
}

export async function loadPostHog(): Promise<PostHog | null> {
  // Local preview serves the production build too, so the build target alone is insufficient. The
  // app's origins are comma-separated, as it serves both leyway.com/backoffice and app.leyway.com.
  if (
    import.meta.env.BACKOFFICE_TARGET !== "cloudflare" ||
    !import.meta.env.PROD ||
    !(import.meta.env.VITE_POSTHOG_APP_ORIGINS ?? "").split(",").includes(window.location.origin)
  ) {
    return null;
  }

  const projectToken = import.meta.env.VITE_POSTHOG_PROJECT_TOKEN;
  const host = import.meta.env.VITE_POSTHOG_HOST;
  if (!projectToken || !host) {
    console.error(
      "PostHog is disabled: configure VITE_POSTHOG_PROJECT_TOKEN and VITE_POSTHOG_HOST.",
    );
    return null;
  }

  try {
    // Imported statically, the SDK would be two thirds of the client entry. Loaded here, only
    // origins that report analytics download it, and hydration never waits for it.
    const { default: posthogClient } = await import("posthog-js");
    posthogClient.init(projectToken, {
      api_host: host,
      // The host may be our reverse proxy, which serves no PostHog UI; the toolbar needs the app host.
      ui_host: "https://eu.posthog.com",
      defaults: "2026-05-30",
      // Each host the app serves signs people in on its own, so each keeps its own analytics
      // identity, rather than sharing one across leyway.com's subdomains.
      cross_subdomain_cookie: false,
      before_send: redactAnalyticsEvent,
      // Events are sent for everyone. Remembering the browser and recording the session need
      // consent; `applyPostHogConsent` turns both on once it is given.
      persistence: hasStoredIdentity(projectToken) ? "localStorage+cookie" : "memory",
      disable_session_recording: true,
      save_campaign_params: false,
      save_referrer: false,
      disable_capture_url_hashes: true,
      mask_all_text: true,
      mask_all_element_attributes: true,
      // Pages show people's business data, so recordings keep the layout, clicks and navigation
      // but replace every text and input with asterisks. Masking leaves images, video, canvases,
      // frames and chosen files visible, so those are blocked outright. Recordings pass through
      // `before_send` too, which strips their URLs' query strings.
      session_recording: {
        maskAllInputs: true,
        maskTextSelector: "*",
        blockSelector: "img, picture, video, canvas, iframe, object, embed, input[type=file]",
        recordHeaders: false,
        recordBody: false,
      },
      // The project turns console capture on for its other apps; logs here may print data.
      enable_recording_console_log: false,
      capture_exceptions: {
        capture_unhandled_errors: true,
        capture_unhandled_rejections: true,
        capture_console_errors: false,
      },
    });
    // Browsers where consent was withdrawn before events stopped needing it are still opted out.
    if (posthogClient.has_opted_out_capturing()) {
      posthogClient.clear_opt_in_out_capturing();
    }
    return posthogClient;
  } catch {
    console.warn("PostHog failed to load; continuing without browser analytics.");
    return null;
  }
}

/**
 * Records the session and remembers the browser between visits once the signed-in person allows it.
 * Without their consent PostHog keeps its identifier in memory only, so nothing is stored on the
 * device, and records no session. Until a signed-in page says who is there, nothing changes: a
 * sign-in page must not clear what the person about to sign in allowed.
 */
export function applyPostHogConsent(posthog: PostHog, signedIn: SignedInAnalyticsConsent): void {
  if (!signedIn.known) {
    return;
  }
  if (signedIn.consent === "granted") {
    posthog.set_config({ persistence: "localStorage+cookie" });
    if (!posthog.sessionRecordingStarted()) {
      posthog.startSessionRecording();
    }
    return;
  }
  posthog.stopSessionRecording();
  // Moving to memory clears what the SDK stored on the device.
  posthog.set_config({ persistence: "memory" });
}
