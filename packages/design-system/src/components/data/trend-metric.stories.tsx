import { TrendMetric } from "./trend-metric";

export default { title: "Data/Trend metric" };

const HELP = "Chats your assistant answered in the last 7 days, against the 7 days before.";

export function Rising() {
  return (
    <div className="max-w-lg">
      <TrendMetric
        icon="agents"
        title="Assistant interactions"
        description="Chats with your assistant this week"
        help={HELP}
        value={1234}
        growth={{ kind: "relative", previous: 1096, period: "the 7 days before" }}
      />
    </div>
  );
}

export function Falling() {
  return (
    <div className="max-w-lg">
      <TrendMetric
        icon="agents"
        title="Assistant interactions"
        description="Chats with your assistant this week"
        help={HELP}
        value={980}
        growth={{ kind: "relative", previous: 1066, period: "the 7 days before" }}
      />
    </div>
  );
}

export function NothingToCompare() {
  return (
    <div className="max-w-lg">
      <TrendMetric
        icon="agents"
        title="Assistant interactions"
        description="Chats with your assistant this week"
        help={HELP}
        value={12}
        growth={{ kind: "relative", previous: 0, period: "the 7 days before" }}
      />
    </div>
  );
}

export function Added() {
  return (
    <div className="max-w-lg">
      <TrendMetric
        icon="layers"
        title="Artifacts"
        description="5 pages, 2 sites"
        help="Pages and sites in this workspace, as the Artifacts page lists them."
        value={7}
        growth={{ kind: "added", added: 2, period: "in the last 7 days" }}
      />
    </div>
  );
}
