import { AssistantFace } from "@leyway/design-system/brand/assistant-face";
import { DEFAULT_ASSISTANT_TINT } from "@leyway/design-system/brand/assistant-tint";
import { ButtonLink } from "@leyway/design-system/controls/button";
import { type Locale, useLocale, useLocalizedPath } from "@leyway/design-system/i18n/locale";
import { Icon, type IconName } from "@leyway/design-system/icon";
import { useAppOrigins } from "@leyway/design-system/layout/app-origins";
import type { ReactNode } from "react";

/**
 * The assistant's introduction: the docs' prose on the left and the assistant's face to its right,
 * centered on the text.
 */
export function AssistantIntro({ children }: { children: ReactNode }) {
  return (
    <div className="docs-assistant-intro">
      <div className="min-w-0">{children}</div>
      <AssistantFace tint={DEFAULT_ASSISTANT_TINT} size="docs" motion="lively" />
    </div>
  );
}

const COPY: Record<
  Locale,
  {
    app: { title: string; description: string; action: string };
    agent: { title: string; description: string; action: string };
  }
> = {
  en: {
    app: {
      title: "In the app",
      description:
        "Open the side drawer with the agent\u2019s face at the top right of every screen. It stays open beside whatever you are looking at.",
      action: "Log in",
    },
    agent: {
      title: "From your own agent",
      description:
        "Connect Claude Code or another MCP client to Leyway, and work with your workspace from where you already are.",
      action: "Connect",
    },
  },
  nl: {
    app: {
      title: "In de app",
      description:
        "Open de zijlade met het gezicht van de agent rechtsboven op elk scherm. Die blijft open naast waar je ook naar kijkt.",
      action: "Inloggen",
    },
    agent: {
      title: "Vanuit je eigen agent",
      description:
        "Koppel Claude Code of een andere MCP-client aan Leyway en werk aan je workspace vanaf de plek waar je al bent.",
      action: "Koppelen",
    },
  },
};

type AccessWay = {
  icon: IconName;
  title: string;
  description: string;
  action: { label: string; to: string; reloadDocument: boolean };
};

/** The two ways to reach the assistant today: the app's drawer, or your own agent over MCP. */
function useAccessWays(): readonly AccessWay[] {
  const copy = COPY[useLocale()];
  const localized = useLocalizedPath();
  const origins = useAppOrigins();
  return [
    {
      icon: "sidebar",
      title: copy.app.title,
      description: copy.app.description,
      // Logging in keeps its path in every language; it reads the visitor's language itself. It is
      // Backoffice's page, another app, so it loads as a document.
      action: {
        label: copy.app.action,
        to: `${origins.app}/backoffice/login`,
        reloadDocument: true,
      },
    },
    {
      icon: "terminal",
      title: copy.agent.title,
      description: copy.agent.description,
      action: { label: copy.agent.action, to: localized("/docs/mcp"), reloadDocument: false },
    },
  ];
}

export function AssistantAccess() {
  return (
    <div className="docs-assistant-access grid gap-cards sm:grid-cols-2">
      {useAccessWays().map((way) => (
        <AccessCard key={way.icon} {...way} />
      ))}
    </div>
  );
}

/** The ways to reach the assistant as a list, for the docs' markdown, where cards would run together. */
export function AssistantAccessList() {
  return (
    <ul>
      {useAccessWays().map((way) => (
        <li key={way.icon}>
          <strong>{way.title}</strong>: {way.description}{" "}
          <a href={way.action.to}>{way.action.label}</a>
        </li>
      ))}
    </ul>
  );
}

function AccessCard({ icon, title, description, action }: AccessWay) {
  return (
    <div className="flex flex-col rounded-[10px] border border-[var(--bo-border)] p-card">
      <span className="flex items-center gap-space-100 font-semibold text-[var(--bo-fg)]">
        <Icon name={icon} className="size-4" />
        {title}
      </span>
      {/* The icon, the description, and the button share the card's left edge. */}
      <span className="mt-space-100 block pb-space-200 text-sm leading-6 text-[var(--bo-muted)]">
        {description}
      </span>
      {/* At the card's foot, so the two cards' buttons line up whatever their text's length. */}
      <ButtonLink
        to={action.to}
        reloadDocument={action.reloadDocument}
        variant="secondary"
        className="mt-auto self-start px-space-200"
      >
        {action.label}
        <Icon name="arrow-right" className="size-4" />
      </ButtonLink>
    </div>
  );
}
