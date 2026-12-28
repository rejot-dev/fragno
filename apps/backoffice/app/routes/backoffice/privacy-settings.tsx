import { Button } from "@leyway/design-system/controls/button";
import { InlineAlert } from "@leyway/design-system/feedback/inline-alert";
import { BackofficeStatusLight } from "@leyway/design-system/feedback/status-light";
import type { BackofficeStatusTone } from "@leyway/design-system/feedback/status-tone";
import { useAppOrigins } from "@leyway/design-system/layout/app-origins";
import { SurfacePanel, SurfacePanelBody } from "@leyway/design-system/layout/surface-panel";
import { data, Form, useNavigation, useOutletContext } from "react-router";

import { backofficePageBodyClassName } from "@/components/backoffice/page-body";
import { requireOwnBrowserSession } from "@/fragno/auth/browser-session.server";
import type { AnalyticsConsent, BackofficeMeData } from "@/fragno/auth/contracts";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import type { Route } from "./+types/privacy-settings";
import { SettingsTabs } from "./settings-tabs";

export function meta() {
  return [
    { title: "Leyway Privacy" },
    { name: "description", content: "Choose whether Leyway may record your sessions." },
  ];
}

export async function action({ request, context, url }: Route.ActionArgs) {
  // Consent is the person's own; an administrator impersonating them may not give it.
  const user = await requireOwnBrowserSession({ request, context, url });
  const consent = (await request.formData()).get("consent");
  if (consent !== "granted" && consent !== "denied") {
    return data({ message: "Allow or decline session recordings." }, { status: 400 });
  }
  await context
    .get(BackofficeWorkerContext)
    .runtime.objects.auth.singleton()
    .commands.answerAnalyticsConsent({ userId: user.id, consent });
  // The layout reloads the person's record, which starts or stops analytics in this tab.
  return null;
}

const CONSENT_STATUS: Record<
  AnalyticsConsent | "unanswered",
  { tone: BackofficeStatusTone; label: string }
> = {
  granted: { tone: "live", label: "Allowed" },
  denied: { tone: "muted", label: "Declined" },
  unanswered: { tone: "waiting", label: "Not chosen" },
};

export default function BackofficePrivacySettings({
  actionData,
}: Pick<Route.ComponentProps, "actionData">) {
  const { me } = useOutletContext<{ me: BackofficeMeData }>();
  const consent = me.user.analyticsConsent;
  const pending = useNavigation().state !== "idle";
  const origins = useAppOrigins();
  const status = CONSENT_STATUS[consent ?? "unanswered"];

  return (
    <div className="flex flex-1 flex-col">
      <h1 className="sr-only">Privacy settings</h1>
      <SettingsTabs active="privacy" />
      <div className={`${backofficePageBodyClassName} flex flex-col gap-space-150`}>
        <SurfacePanel
          caption="Session recordings"
          actions={<BackofficeStatusLight tone={status.tone}>{status.label}</BackofficeStatusLight>}
        >
          <SurfacePanelBody>
            <div className="max-w-3xl space-y-space-150 text-sm text-pretty text-[var(--bo-muted)]">
              <p>
                Leyway uses PostHog to see which pages and features people use and to report errors
                in the browser. With your consent it also records sessions: how pages look and how
                you move through them, with all text and everything you type hidden, and images left
                out. Without your consent, no session is recorded and PostHog stores nothing on your
                device.
              </p>
              <p>
                Your choice is saved to your account, so it applies wherever you sign in. Details
                are in our{" "}
                <a
                  href={`${origins.site}/legal/privacy`}
                  className="underline underline-offset-2 hover:text-[var(--bo-fg)]"
                >
                  Privacy policy
                </a>
                .
              </p>
              {actionData ? <InlineAlert>{actionData.message}</InlineAlert> : null}
              <Form method="post" className="flex flex-wrap items-center gap-gutter">
                <Button
                  type="submit"
                  name="consent"
                  value="granted"
                  variant="accent"
                  disabled={consent === "granted" || pending}
                >
                  Allow recordings
                </Button>
                <Button
                  type="submit"
                  name="consent"
                  value="denied"
                  variant="secondary"
                  disabled={consent === "denied" || pending}
                >
                  Decline recordings
                </Button>
              </Form>
            </div>
          </SurfacePanelBody>
        </SurfacePanel>
      </div>
    </div>
  );
}
