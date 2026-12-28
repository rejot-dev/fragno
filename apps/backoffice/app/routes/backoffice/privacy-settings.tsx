import { Select } from "@leyway/design-system/controls/select";
import { InlineAlert } from "@leyway/design-system/feedback/inline-alert";
import { useAppOrigins } from "@leyway/design-system/layout/app-origins";
import { SettingRow, SettingRows } from "@leyway/design-system/layout/setting-rows";
import { data, useNavigation, useOutletContext, useSubmit } from "react-router";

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
  // The layout reloads the person's record, which starts or stops session recording in this tab.
  return null;
}

// Someone who hasn't answered sees the placeholder, so neither choice is made for them.
const CONSENT_OPTIONS = [
  { value: "granted", label: "Allowed", icon: "activity" },
  { value: "denied", label: "Declined", icon: "slash" },
] as const;

function isAnalyticsConsent(value: unknown): value is AnalyticsConsent {
  return value === "granted" || value === "denied";
}

export default function BackofficePrivacySettings({
  actionData,
}: Pick<Route.ComponentProps, "actionData">) {
  const { me } = useOutletContext<{ me: BackofficeMeData }>();
  const pending = useNavigation().state !== "idle";
  const submit = useSubmit();
  const origins = useAppOrigins();

  return (
    <div className="flex flex-1 flex-col">
      <h1 className="sr-only">Privacy settings</h1>
      <SettingsTabs active="privacy" />
      <div className={`${backofficePageBodyClassName} flex flex-col gap-space-300`}>
        <SettingRows>
          <SettingRow
            id="privacy-analytics"
            title="Session recordings"
            description={
              <>
                <p>
                  Leyway uses PostHog to see which pages and features people use and to report
                  errors in the browser. With your consent it also records sessions, with all text
                  and everything you type hidden and images left out. Without it, no session is
                  recorded and PostHog stores nothing on your device.
                </p>
                <p className="text-xs text-[var(--bo-muted-2)]">
                  Saved to your account, so it applies wherever you sign in: in this tab at once,
                  and in other tabs and browsers when they next load a page. See the{" "}
                  <a
                    href={`${origins.site}/legal/privacy`}
                    className="underline underline-offset-2 hover:text-[var(--bo-fg)]"
                  >
                    Privacy policy
                  </a>
                  .
                </p>
              </>
            }
          >
            <Select
              aria-label="Session recordings"
              options={CONSENT_OPTIONS}
              value={me.user.analyticsConsent}
              placeholder="Not chosen"
              disabled={pending}
              onValueChange={(consent) => {
                if (isAnalyticsConsent(consent)) {
                  void submit({ consent }, { method: "post" });
                }
              }}
            />
          </SettingRow>
        </SettingRows>
        {actionData ? <InlineAlert>{actionData.message}</InlineAlert> : null}
      </div>
    </div>
  );
}
