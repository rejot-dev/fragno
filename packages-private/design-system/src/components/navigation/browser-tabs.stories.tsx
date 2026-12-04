import { Tabs } from "@base-ui/react/tabs";

import { Icon } from "../icon";
import { BrowserTab, BrowserTabList } from "./browser-tabs";

export default { title: "Navigation/Browser tabs" };

// The dashboard's tabs switching panels in place, as the landing page's cases do.
export function WithPanels() {
  return (
    <Tabs.Root defaultValue="accounting" className="max-w-xl">
      <BrowserTabList aria-label="Example businesses">
        <BrowserTab value="accounting">
          <Icon name="file-text" />
          Accounting
        </BrowserTab>
        <BrowserTab value="shop">
          <Icon name="shopping-bag" />
          E-commerce
        </BrowserTab>
        <BrowserTab value="archived" disabled>
          Archived
        </BrowserTab>
      </BrowserTabList>
      <Tabs.Panel value="accounting" className="pt-space-200 text-sm text-[var(--bo-muted)]">
        Receipts that book themselves.
      </Tabs.Panel>
      <Tabs.Panel value="shop" className="pt-space-200 text-sm text-[var(--bo-muted)]">
        Returns handled before the morning coffee.
      </Tabs.Panel>
    </Tabs.Root>
  );
}
