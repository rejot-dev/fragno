import { Icon } from "../icon";
import { ActionItem } from "./action-item";
import { IconButton } from "./button";
import { SourceCatalog, type SourceCatalogItem } from "./source-catalog";

export default { title: "Controls/Source catalog" };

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

const ITEMS: SourceCatalogItem[] = [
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
    description: "A source without categories is listed under Other.",
    icon: { kind: "symbol", name: "box" },
    categories: [],
    attention: null,
    to: "#custom",
  },
];

export function Sources() {
  return (
    <div className="flex h-[560px] max-w-4xl flex-col">
      <SourceCatalog
        empty={null}
        label="Sources to connect"
        itemNoun={{ one: "source", other: "sources" }}
        searchExamples="like Gmail or Linear"
        items={ITEMS}
        leadingCategoryIds={LEADING_CATEGORY_IDS}
        complete
        pendingCategories={[]}
        scrollsToExpanded
        expanded={null}
        footer={null}
      />
    </div>
  );
}

export function ExpandedSource() {
  return (
    <div className="flex h-[560px] max-w-4xl flex-col">
      <SourceCatalog
        empty={null}
        label="Sources to connect"
        itemNoun={{ one: "source", other: "sources" }}
        searchExamples="like Gmail or Linear"
        items={ITEMS}
        leadingCategoryIds={LEADING_CATEGORY_IDS}
        complete
        pendingCategories={[]}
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

/**
 * Before the catalog arrives: the configured source is listed, and the category row already holds
 * every category with the number of sources it is expected to hold.
 */
export function SourcesArriving() {
  return (
    <div className="flex h-[560px] max-w-4xl flex-col">
      <SourceCatalog
        empty={null}
        label="Sources to connect"
        itemNoun={{ one: "source", other: "sources" }}
        searchExamples="like Gmail or Linear"
        items={ITEMS.filter((item) => item.categories[0]?.id === configured.id)}
        leadingCategoryIds={LEADING_CATEGORY_IDS}
        complete={false}
        pendingCategories={[
          { ...popular, count: 11 },
          { ...communication, count: 169 },
          { ...developerTools, count: 178 },
          { ...documents, count: 44 },
          { ...productivity, count: 309 },
          { ...storage, count: 5 },
        ]}
        scrollsToExpanded
        expanded={null}
        footer={
          <p className="py-space-400 text-center text-sm text-[var(--bo-muted)]">
            Loading sources…
          </p>
        }
      />
    </div>
  );
}
