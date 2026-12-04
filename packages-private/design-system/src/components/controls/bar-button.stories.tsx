import { BarButton, BarButtonLink } from "./bar-button";

export default { title: "Controls/Bar button" };

export function Cells() {
  return (
    <div className="flex h-16 w-[40rem] items-stretch border border-[color:var(--bo-border)]">
      <BarButton
        side="start"
        icon="sliders"
        label="Agent settings"
        text={{ value: "Settings", shown: "always" }}
        pressed={false}
        onClick={() => undefined}
      />
      <BarButton
        side="start"
        icon="sliders"
        label="Back to chat"
        text={{ value: "Settings", shown: "always" }}
        pressed
        onClick={() => undefined}
      />
      <div className="ml-auto flex items-stretch">
        <BarButtonLink
          side="end"
          icon="plus"
          label="Connect a source"
          text={{ value: "Connect", shown: "wide" }}
          to="/connect"
          current={false}
        />
        <BarButton
          side="end"
          icon="x"
          label="Close"
          text={null}
          pressed={null}
          onClick={() => undefined}
        />
      </div>
    </div>
  );
}
