import { BackofficeTabHeader } from "@leyway/design-system/navigation/tab-header";

type AutomationSubpageTab = {
  id: string;
  label: string;
  to: string;
  disabled?: boolean;
  onSelect?: () => void;
};

export function AutomationSubpageTabs({
  tabs,
  activeTab,
  ariaLabel,
}: {
  tabs: readonly AutomationSubpageTab[];
  activeTab: string;
  ariaLabel: string;
}) {
  const items = tabs.map((tab) => ({
    ...tab,
    icon: null,
    active: activeTab === tab.id,
  }));

  return (
    <BackofficeTabHeader
      trail={[]}
      items={items}
      ariaLabel={ariaLabel}
      trailing={null}
      options={null}
    />
  );
}
