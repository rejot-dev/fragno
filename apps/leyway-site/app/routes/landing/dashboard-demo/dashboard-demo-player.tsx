import { AppPreviewPlayer } from "@leyway/design-system/app-preview/app-preview-player";
import { type Locale, useLocale } from "@leyway/design-system/i18n/locale";

import { DashboardDemo } from "./dashboard-demo";
import type { DashboardDemoState } from "./dashboard-demo-state";
import { DASHBOARD_DEMOS, type DashboardDemoScene, sceneAt } from "./dashboard-demo-story";

const COPY: Record<Locale, { label: string }> = {
  en: {
    label:
      "The Leyway dashboard, in one story: someone asks the agent to connect Google Drive and Slack, then for a page of this week's signups, then to tell #sales on Slack about every Business signup.",
  },
  nl: {
    label:
      "Het Leyway-dashboard in één verhaal: iemand vraagt de agent om Google Drive en Slack te koppelen, dan om een pagina met de aanmeldingen van deze week, en dan om #sales op Slack te laten weten wanneer iemand zich aanmeldt voor het Business-abonnement.",
  },
};

/** The dashboard demo in a glossy screen, playing its story's parts one after another on a loop. */
export function DashboardDemoPlayer({ state }: { state: DashboardDemoState }) {
  const locale = useLocale();
  return (
    <AppPreviewPlayer
      gloss
      playButtonWidth="sidebar"
      label={COPY[locale].label}
      chapters={DASHBOARD_DEMOS.map((demo) => ({
        title: demo.title[locale],
        icon: demo.icon,
        durationMs: demo.durationMs,
      }))}
      sceneAt={(index, played) => sceneAt(locale, index, played)}
      sameScene={sameScene}
      render={(scene) => <DashboardDemo state={state} scene={scene} />}
    />
  );
}

function sameScene(a: DashboardDemoScene, b: DashboardDemoScene) {
  return (
    a.demo === b.demo &&
    a.drawerOpen === b.drawerOpen &&
    a.draft === b.draft &&
    a.sent === b.sent &&
    a.work === b.work &&
    a.step === b.step &&
    a.consent === b.consent &&
    a.replied === b.replied &&
    a.resultShown === b.resultShown
  );
}
