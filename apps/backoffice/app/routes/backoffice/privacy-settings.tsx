import { PillButton, PillLabel } from "@leyway/design-system/controls/pill-button";
import { BackofficeStatusLight } from "@leyway/design-system/feedback/status-light";
import type { BackofficeStatusTone } from "@leyway/design-system/feedback/status-tone";
import { useAppOrigins } from "@leyway/design-system/layout/app-origins";
import { SurfacePanel, SurfacePanelBody } from "@leyway/design-system/layout/surface-panel";

import {
  type AnalyticsConsentState,
  answerAnalyticsConsent,
  useAnalyticsConsent,
} from "@/analytics-consent";
import { backofficePageBodyClassName } from "@/components/backoffice/page-body";

import { SettingsTabs } from "./settings-tabs";

export function meta() {
  return [
    { title: "Leyway Privacy" },
    { name: "description", content: "Choose whether Leyway may use analytics in this browser." },
  ];
}

const CONSENT_STATUS: Record<AnalyticsConsentState, { tone: BackofficeStatusTone; label: string }> =
  {
    granted: { tone: "live", label: "Allowed" },
    denied: { tone: "muted", label: "Declined" },
    unanswered: { tone: "waiting", label: "Not chosen" },
    unknown: { tone: "muted", label: "Checking" },
  };

export default function BackofficePrivacySettings() {
  const consent = useAnalyticsConsent();
  const origins = useAppOrigins();
  const status = CONSENT_STATUS[consent];

  return (
    <div className="flex flex-1 flex-col">
      <h1 className="sr-only">Privacy settings</h1>
      <SettingsTabs active="privacy" />
      <div className={`${backofficePageBodyClassName} flex flex-col gap-space-150`}>
        <SurfacePanel
          caption="Analytics"
          actions={<BackofficeStatusLight tone={status.tone}>{status.label}</BackofficeStatusLight>}
        >
          <SurfacePanelBody>
            <div className="max-w-3xl space-y-space-150 text-sm text-pretty text-[var(--bo-muted)]">
              <p>
                With your consent, Leyway uses PostHog to see which pages and features you use and
                to report errors in your browser. It also records sessions: how pages look and how
                you move through them, with all text and everything you type hidden, and images left
                out. Without your consent, no analytics runs in your browser.
              </p>
              <p>
                Your choice is stored in this browser and applies to it alone. Details are in our{" "}
                <a
                  href={`${origins.site}/legal/privacy`}
                  className="underline underline-offset-2 hover:text-[var(--bo-fg)]"
                >
                  Privacy policy
                </a>
                .
              </p>
              <div className="flex flex-wrap items-center gap-space-150">
                <PillButton
                  variant={consent === "granted" ? "outlined" : "filled"}
                  size="default"
                  ring={false}
                  disabled={consent === "granted" || consent === "unknown"}
                  onClick={() => {
                    answerAnalyticsConsent("granted");
                  }}
                >
                  <PillLabel>Allow analytics</PillLabel>
                </PillButton>
                <PillButton
                  variant="outlined"
                  size="default"
                  ring={false}
                  disabled={consent === "denied" || consent === "unknown"}
                  onClick={() => {
                    answerAnalyticsConsent("denied");
                  }}
                >
                  <PillLabel>Decline analytics</PillLabel>
                </PillButton>
              </div>
            </div>
          </SurfacePanelBody>
        </SurfacePanel>
      </div>
    </div>
  );
}
