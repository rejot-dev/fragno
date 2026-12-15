import { Tabs } from "@base-ui/react/tabs";
import type { AutomationEventMatcher, AutomationRouteDefinition } from "@leyway/api/v0/automation";
import { ButtonLink } from "@leyway/design-system/controls/button";
import { SourceView } from "@leyway/design-system/data/source-view";
import { Spinner } from "@leyway/design-system/feedback/spinner";
import { Icon } from "@leyway/design-system/icon";
import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";
import { useState, type ReactNode } from "react";
import { Streamdown } from "streamdown";

import { visualizeWorkflowSource } from "@fragno-dev/workflow-visualizer-tokens";

import { artifactKind } from "@/artifacts/kinds";
import type { ResolvedWorkflowRuntimeToolCall } from "@/fragno/runtime-tools/workflow-catalog";
import { parseFrontmatter } from "@/lib/frontmatter";
import { formatTimestampInTimeZone } from "@/routes/backoffice/automations/formatting";
import { ScriptWorkflowGraph } from "@/routes/backoffice/automations/script-view/workflow-graph";

export type WorkflowFileRouting =
  | { status: "unavailable" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; routes: readonly AutomationRouteDefinition[] };

export type FilesContentPreview = {
  title: string;
  contentType: string | null;
  metadata: Record<string, unknown> | null;
  textContent: string | null;
  /** Same-origin URL serving the file bytes for embedding; null when the host has no file route. */
  inlineHref: string | null;
  workflowRouting: WorkflowFileRouting;
  /** Where the selected page opens; null outside `/workspace` and in hosts without pages. */
  pageHref: string | null;
};

type FilesContentRenderer = {
  id: string;
  renderBefore?: (preview: FilesContentPreview) => ReactNode;
  render: (preview: FilesContentPreview) => ReactNode;
};

const EMPTY_WORKFLOW_RUNTIME_TOOL_CALLS: ReadonlyMap<
  string,
  readonly ResolvedWorkflowRuntimeToolCall[]
> = new Map();

const WorkflowRenderer: FilesContentRenderer = {
  id: "workflow",
  render(preview) {
    return <WorkflowFilePreview preview={preview} />;
  },
};

const WORKFLOW_PREVIEW_VIEWS = [
  { id: "code", label: "Code", icon: "code" },
  { id: "graph", label: "Graph", icon: "share-2" },
] as const;

/** Read-only workflow previews share Code/Graph tabs; unavailable routing omits runtime details. */
export function WorkflowFilePreview({ preview }: { preview: FilesContentPreview }) {
  const [view, setView] = useState<(typeof WORKFLOW_PREVIEW_VIEWS)[number]["id"]>("graph");
  const source = preview.textContent ?? "";
  const visualization = visualizeWorkflowSource(preview.title, source, {
    fallbackName: preview.title.replace(/\.workflow\.js$/iu, ""),
  });

  return (
    <Tabs.Root value={view} className="flex h-full min-h-0 flex-col">
      <BackofficeTabHeader
        trail={[]}
        items={WORKFLOW_PREVIEW_VIEWS.map((option) => ({
          id: option.id,
          label: option.label,
          icon: option.icon,
          active: option.id === view,
          onSelect: () => {
            setView(option.id);
          },
        }))}
        ariaLabel="Workflow preview views"
        trailing={null}
        options={null}
      />

      {/* The graph fills the panel, so the code scrolls inside the same height. */}
      <Tabs.Panel
        value="code"
        tabIndex={0}
        className="backoffice-scroll min-h-0 flex-1 overflow-auto overscroll-contain pt-space-100 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-[color:var(--bo-accent)]"
      >
        <SourceView source={source} label="Workflow code" />
      </Tabs.Panel>
      <Tabs.Panel value="graph" className="flex min-h-0 flex-1 flex-col pt-space-100">
        <WorkflowStartRouteSummary routing={preview.workflowRouting} />
        <div className="min-h-0 flex-1 [--bo-accent-bg:color-mix(in_srgb,var(--bo-blue-4)_24%,var(--bo-panel))] [--bo-accent-fg:var(--bo-blue-1)] [--bo-accent:var(--bo-blue-2)] dark:[--bo-accent-bg:color-mix(in_srgb,var(--bo-blue-1)_20%,var(--bo-panel))] dark:[--bo-accent-fg:var(--bo-blue-4)]">
          <ScriptWorkflowGraph
            visualization={visualization}
            detailMode="simple"
            runtimeToolCallsByStepId={EMPTY_WORKFLOW_RUNTIME_TOOL_CALLS}
            selectedRun={null}
            sourceCode={source}
            fillHeight
          />
        </div>
      </Tabs.Panel>
    </Tabs.Root>
  );
}

function WorkflowStartRouteSummary({ routing }: { routing: WorkflowFileRouting }) {
  if (routing.status === "unavailable") {
    return null;
  }
  if (routing.status === "loading") {
    return (
      <div role="status" className="mb-space-100 flex shrink-0 justify-center py-space-100">
        <Spinner />
        <span className="sr-only">Synchronizing workflow routes</span>
      </div>
    );
  }
  if (routing.status === "error") {
    return (
      <div
        role="alert"
        className="mb-space-100 flex shrink-0 items-start gap-space-100 border border-[color:var(--bo-failed)] bg-[var(--bo-failed-bg)] px-space-100 py-space-100 text-xs text-[var(--bo-failed)]"
      >
        <Icon name="alert-triangle" className="mt-space-025 size-3.5 shrink-0" />
        <span>Workflow routing unavailable: {routing.message}</span>
      </div>
    );
  }
  if (routing.routes.length === 0) {
    return (
      <div className="mb-space-100 shrink-0 border border-dashed border-[color:var(--bo-border-strong)] bg-[var(--bo-panel)] px-space-100 py-space-100 text-xs text-[var(--bo-muted)]">
        No configured route starts this workflow.
      </div>
    );
  }

  return (
    <section
      aria-label="Workflow start routes"
      className="backoffice-scroll mb-space-100 max-h-48 shrink-0 space-y-space-100 overflow-auto overscroll-contain"
    >
      {routing.routes.map((route) => (
        <div
          key={route.id}
          className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] px-space-100 py-space-100"
        >
          <div className="flex min-w-0 items-start justify-between gap-space-100">
            <div className="flex min-w-0 items-start gap-space-100">
              <span className="flex size-7 shrink-0 items-center justify-center bg-[var(--bo-accent-bg)] text-[var(--bo-accent-strong)]">
                {route.trigger.kind === "event" ? (
                  <Icon name="shield" className="size-3.5" />
                ) : (
                  <Icon name="calendar" className="size-3.5" />
                )}
              </span>
              <div className="min-w-0">
                <p className="text-[9px] font-semibold tracking-[0.18em] text-[var(--bo-accent-strong)] uppercase">
                  {route.trigger.kind === "event" ? "Runs on" : "Scheduled"}
                  {route.enabled ? "" : " · Disabled"}
                </p>
                <p className="mt-space-050 font-mono text-xs font-semibold break-all text-[var(--bo-fg)]">
                  {workflowRouteTriggerText(route)}
                </p>
                {route.trigger.kind === "event" && route.trigger.matcher ? (
                  <p className="mt-space-050 font-mono text-[10px] leading-4 break-all text-[var(--bo-muted)]">
                    {automationEventMatcherText(route.trigger.matcher)}
                  </p>
                ) : null}
                {route.trigger.kind === "schedule" ? (
                  <p className="mt-space-050 text-[10px] leading-4 text-[var(--bo-muted)] tabular-nums">
                    Next ·{" "}
                    {route.nextOccurrenceAt ? (
                      <time dateTime={route.nextOccurrenceAt}>
                        {formatTimestampInTimeZone(
                          route.nextOccurrenceAt,
                          route.trigger.cadence.kind === "cron"
                            ? route.trigger.cadence.timeZone
                            : "UTC",
                        )}
                      </time>
                    ) : (
                      "None queued"
                    )}
                  </p>
                ) : null}
              </div>
            </div>
            <span className="max-w-48 shrink-0 truncate text-[9px] text-[var(--bo-muted-2)]">
              {route.name}
            </span>
          </div>
        </div>
      ))}
    </section>
  );
}

function workflowRouteTriggerText(route: AutomationRouteDefinition): string {
  if (route.trigger.kind === "event") {
    return `${route.trigger.source} / ${route.trigger.eventType}`;
  }
  if (route.trigger.cadence.kind === "once") {
    return `Once · ${route.trigger.cadence.at}`;
  }
  return `Cron · ${route.trigger.cadence.expression} · ${route.trigger.cadence.timeZone}`;
}

function automationEventMatcherText(matcher: AutomationEventMatcher): string {
  if ("all" in matcher) {
    return matcher.all.map(automationEventMatcherText).map(parenthesizeMatcherText).join(" and ");
  }
  if ("any" in matcher) {
    return matcher.any.map(automationEventMatcherText).map(parenthesizeMatcherText).join(" or ");
  }
  if ("not" in matcher) {
    return `not (${automationEventMatcherText(matcher.not)})`;
  }
  if ("actor" in matcher) {
    const actor = matcher.actor;
    return [
      `${actor.participation} actor`,
      actor.scope,
      actor.source,
      actor.type,
      actor.id,
      "role" in actor ? actor.role : undefined,
    ]
      .filter((value): value is string => Boolean(value))
      .join(" · ");
  }

  const operator =
    matcher.op === "eq"
      ? "equals"
      : matcher.op === "neq"
        ? "does not equal"
        : matcher.op === "startsWith"
          ? "starts with"
          : matcher.op;
  if (matcher.op === "exists") {
    return `${matcher.path} exists`;
  }
  return `${matcher.path} ${operator} ${formatMatcherValue(matcher.value)}`;
}

function parenthesizeMatcherText(value: string): string {
  return `(${value})`;
}

function formatMatcherValue(value: unknown): string {
  return JSON.stringify(value) ?? String(value);
}

const PageRenderer: FilesContentRenderer = {
  id: "page",
  render(preview) {
    return <PageFilePreview preview={preview} />;
  },
};

/** Pages render with live data on their own route, which the preview links to. */
function PageFilePreview({ preview }: { preview: FilesContentPreview }) {
  return (
    <div>
      {preview.pageHref === null ? null : (
        <div className="mb-space-150">
          <ButtonLink to={preview.pageHref} variant="secondary">
            <Icon name="layout" />
            Open page
          </ButtonLink>
        </div>
      )}
      <SourceView source={preview.textContent ?? ""} label="Page source" />
    </div>
  );
}

const TextRenderer: FilesContentRenderer = {
  id: "text",
  render(preview) {
    return <SourceView source={preview.textContent ?? ""} label={preview.title} />;
  },
};

const MarkdownRenderer: FilesContentRenderer = {
  id: "markdown",
  renderBefore(preview) {
    const { frontmatter } = readMarkdownDocument(preview);
    if (!frontmatter || Object.keys(frontmatter).length === 0) {
      return null;
    }

    return (
      <section className="bg-[var(--bo-panel-2)] p-space-100 shadow-[inset_0_0_0_1px_var(--bo-border)] md:p-space-150">
        <p className="text-[9px] font-semibold tracking-[0.2em] text-[var(--bo-muted-2)] uppercase">
          Frontmatter
        </p>
        <dl className="mt-space-100 divide-y divide-[var(--bo-border)] border-y border-[var(--bo-border)]">
          {Object.entries(frontmatter).map(([key, value]) => (
            <div
              key={key}
              className="grid gap-space-050 py-space-100 sm:grid-cols-[9rem_minmax(0,1fr)] sm:gap-space-150"
            >
              <dt className="font-mono text-[10px] font-semibold text-[var(--bo-muted-2)]">
                {key}
              </dt>
              <dd className="min-w-0 text-sm leading-5 break-words text-[var(--bo-fg)]">
                {formatFrontmatterValue(value)}
              </dd>
            </div>
          ))}
        </dl>
      </section>
    );
  },
  render(preview) {
    const { body } = readMarkdownDocument(preview);

    return (
      <Streamdown
        mode="streaming"
        className="bo-file-markdown bo-session-markdown max-w-[72ch] text-sm leading-7 text-pretty"
        controls={{ code: true, table: true }}
        skipHtml
      >
        {body}
      </Streamdown>
    );
  },
};

function formatFrontmatterValue(value: unknown): string | undefined {
  if (typeof value === "string") {
    return value;
  }
  if (value === null) {
    return "null";
  }
  if (typeof value === "number" || typeof value === "boolean") {
    return String(value);
  }

  return JSON.stringify(value);
}

function readMarkdownDocument(preview: FilesContentPreview) {
  const content = preview.textContent ?? "";
  const parsed = parseFrontmatter<Record<string, unknown>>(content);

  return parsed.ok ? parsed.value : { frontmatter: null, body: content };
}

const ImageRenderer: FilesContentRenderer = {
  id: "image",
  render(preview) {
    const src = getImageSource(preview);
    if (!src) {
      return (
        <p className="text-sm text-[var(--bo-muted)]">
          No image preview source is available for this file.
        </p>
      );
    }

    return <ImagePreview key={src} src={src} alt={preview.title} />;
  },
};

/** The browser decides which image/* formats it can decode; unsupported ones fall back to a message. */
function ImagePreview({ src, alt }: { src: string; alt: string }) {
  const [failed, setFailed] = useState(false);
  if (failed) {
    return (
      <p className="text-sm text-[var(--bo-muted)]">
        This browser cannot display this image format. Download the file to view it.
      </p>
    );
  }

  return (
    <img
      src={src}
      alt={alt}
      onError={() => {
        setFailed(true);
      }}
      className="h-full max-h-full max-w-full bg-[var(--bo-panel)] object-contain outline outline-1 -outline-offset-1 outline-black/10 dark:outline-white/10"
    />
  );
}

const FILES_CONTENT_RENDERERS_BY_CONTENT_TYPE = new Map<string, FilesContentRenderer>([
  ["text/plain", TextRenderer],
  ["text/markdown", MarkdownRenderer],
  ["text/x-shellscript", TextRenderer],
  ["text/typescript", TextRenderer],
  ["application/json", TextRenderer],
]);

export function resolveFilesContentRenderer(
  preview: FilesContentPreview,
): FilesContentRenderer | null {
  const kind = artifactKind(preview.title);
  if (kind === "workflow" && preview.textContent !== null) {
    return WorkflowRenderer;
  }
  if (kind === "page" && preview.textContent !== null) {
    return PageRenderer;
  }

  const normalizedContentType = normalizeMediaType(preview.contentType);

  if (normalizedContentType) {
    const exactRenderer = FILES_CONTENT_RENDERERS_BY_CONTENT_TYPE.get(normalizedContentType);
    if (exactRenderer) {
      return exactRenderer;
    }
    if (normalizedContentType.startsWith("text/")) {
      return TextRenderer;
    }
    if (normalizedContentType.startsWith("image/")) {
      return ImageRenderer;
    }
  }

  return preview.textContent !== null ? TextRenderer : null;
}

function getImageSource(preview: FilesContentPreview): string | null {
  const candidates = [
    readString(preview.metadata, "previewUrl"),
    readString(preview.metadata, "dataUrl"),
    readString(preview.metadata, "src"),
    readString(preview.metadata, "url"),
  ];

  for (const candidate of candidates) {
    if (candidate && isAllowedImageSource(candidate)) {
      return candidate;
    }
  }
  if (preview.inlineHref) {
    return preview.inlineHref;
  }
  if (normalizeMediaType(preview.contentType) === "image/svg+xml" && preview.textContent) {
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(preview.textContent)}`;
  }
  return null;
}

function normalizeMediaType(contentType: string | null): string | null {
  return contentType?.split(";", 1)[0]?.trim().toLowerCase() || null;
}

function isAllowedImageSource(candidate: string): boolean {
  if (candidate.startsWith("/") && !candidate.startsWith("//")) {
    return true;
  }
  if (/^data:image\/[\w.+-]+(?:;[^,]*)?,/iu.test(candidate)) {
    return true;
  }
  if (typeof location === "undefined") {
    return false;
  }

  try {
    const url = new URL(candidate);
    return (
      (url.protocol === "http:" || url.protocol === "https:") && url.origin === location.origin
    );
  } catch {
    return false;
  }
}

function readString(value: Record<string, unknown> | null, key: string): string | null {
  const candidate = value?.[key];
  return typeof candidate === "string" && candidate.length > 0 ? candidate : null;
}
