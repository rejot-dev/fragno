import { PaneSpinner } from "../feedback/pane-message";
import { Icon } from "../icon";
import { ActionItem } from "./action-item";
import { IconButton } from "./button";
import { IntegrationCatalog, type IntegrationCatalogItem } from "./integration-catalog";

export default { title: "Controls/Integration catalog" };

const communication = { id: "communication", label: "Communication" };
const developerTools = { id: "developer_tools", label: "Developer Tools" };
const productivity = { id: "productivity", label: "Productivity" };
const storage = { id: "storage", label: "Storage" };
const documents = { id: "documents", label: "Documents & Content" };
const popular = { id: "popular", label: "Popular" };
const configured = { id: "configured", label: "Configured" };
const LEADING_CATEGORY_IDS = [configured.id, popular.id];

function oomolLogo(name: string) {
  return { kind: "image" as const, url: `https://static.oomol.com/logo/third-party/${name}.svg` };
}

const ITEMS: IntegrationCatalogItem[] = [
  {
    id: "gmail",
    label: "Gmail",
    description: "Email conversations, labels, drafts, and mailbox management",
    icon: oomolLogo("Gmail"),
    categories: [configured, popular, communication, productivity],
    attention: null,
    to: "#gmail",
  },
  {
    id: "googledrive",
    label: "Google Drive",
    description: "Cloud file storage, organization, and document sharing",
    icon: oomolLogo("Google%20Drive"),
    categories: [storage, productivity, documents],
    attention: null,
    to: "#googledrive",
  },
  {
    id: "linear",
    label: "Linear",
    description: "Product and engineering issue, project, and cycle management",
    icon: oomolLogo("Linear"),
    categories: [popular, productivity, developerTools],
    attention: null,
    to: "#linear",
  },
  {
    id: "notion",
    label: "Notion",
    description: "Shared workspace for documents, pages, and databases",
    icon: oomolLogo("Notion"),
    // Configured, but its sign-in never finished.
    categories: [configured, productivity, documents],
    attention: "Not ready",
    to: "#notion",
  },
  {
    id: "telegram",
    label: "Telegram",
    description: "A Telegram bot that receives chat messages and replies to them.",
    icon: { kind: "symbol", name: "send" },
    categories: [communication],
    attention: null,
    to: "#telegram",
  },
  {
    id: "github",
    label: "GitHub",
    description: "Repositories, issues, and pull requests through a GitHub App installation.",
    icon: { kind: "symbol", name: "github" },
    categories: [developerTools],
    attention: null,
    to: "#github",
  },
  {
    id: "webhook",
    label: "Inbound webhook",
    description: "A public URL that accepts a provider's webhook deliveries.",
    icon: { kind: "symbol", name: "zap" },
    categories: [developerTools],
    attention: null,
    to: "#webhook",
  },
  {
    id: "custom",
    label: "Internal tool",
    description: "An integration without categories is listed under Other.",
    icon: { kind: "symbol", name: "box" },
    categories: [],
    attention: null,
    to: "#custom",
  },
];

export function Integrations() {
  return (
    <div className="flex h-[560px] max-w-4xl flex-col">
      <IntegrationCatalog
        empty={null}
        label="Integrations to connect"
        itemNoun={{ one: "integration", other: "integrations" }}
        searchExamples="like Gmail or Linear"
        items={ITEMS}
        leadingCategoryIds={LEADING_CATEGORY_IDS}
        complete
        scrollsToExpanded
        expanded={null}
        footer={null}
      />
    </div>
  );
}

export function ExpandedIntegration() {
  return (
    <div className="flex h-[560px] max-w-4xl flex-col">
      <IntegrationCatalog
        empty={null}
        label="Integrations to connect"
        itemNoun={{ one: "integration", other: "integrations" }}
        searchExamples="like Gmail or Linear"
        items={ITEMS}
        leadingCategoryIds={LEADING_CATEGORY_IDS}
        complete
        scrollsToExpanded
        footer={null}
        expanded={{
          id: "gmail",
          content: (
            <div className="flex flex-col gap-space-100">
              <p className="text-xs leading-5 text-pretty text-[var(--bo-muted)]">
                Your agents can use Gmail now. Next, put it to work in a workflow.
              </p>
              <ActionItem icon="share-2" emphasis="primary">
                Create a workflow
              </ActionItem>
            </div>
          ),
          action: (
            <IconButton label="Gmail settings">
              <Icon name="settings" className="size-4" />
            </IconButton>
          ),
        }}
      />
    </div>
  );
}

/** An open integration that needs attention: a warning triangle sits on its icon's corner. */
export function ExpandedIntegrationNeedingAttention() {
  return (
    <div className="flex h-[560px] max-w-4xl flex-col">
      <IntegrationCatalog
        empty={null}
        label="Integrations to connect"
        itemNoun={{ one: "integration", other: "integrations" }}
        searchExamples="like Gmail or Linear"
        items={ITEMS}
        leadingCategoryIds={LEADING_CATEGORY_IDS}
        complete
        scrollsToExpanded
        footer={null}
        expanded={{
          id: "notion",
          content: (
            <div className="flex flex-col gap-space-100">
              <p className="text-xs leading-5 text-pretty text-[var(--bo-muted)]">
                The sign-in to Notion never finished, so your agents cannot use it yet.
              </p>
              <ActionItem icon="log-in" emphasis="primary">
                Finish signing in
              </ActionItem>
            </div>
          ),
          action: (
            <IconButton label="Notion settings">
              <Icon name="settings" className="size-4" />
            </IconButton>
          ),
        }}
      />
    </div>
  );
}

/**
 * Before the catalog arrives: the configured integration is listed, its category alone in the row,
 * and a spinner at the end of the list says the rest are on their way.
 */
export function IntegrationsArriving() {
  return (
    <div className="flex h-[560px] max-w-4xl flex-col">
      <IntegrationCatalog
        empty={null}
        label="Integrations to connect"
        itemNoun={{ one: "integration", other: "integrations" }}
        searchExamples="like Gmail or Linear"
        items={ITEMS.filter((item) => item.categories[0]?.id === configured.id)}
        leadingCategoryIds={LEADING_CATEGORY_IDS}
        complete={false}
        scrollsToExpanded
        expanded={null}
        footer={<PaneSpinner label="Loading integrations" />}
      />
    </div>
  );
}
