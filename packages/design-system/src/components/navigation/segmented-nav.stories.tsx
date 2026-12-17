import { SegmentedNav } from "./segmented-nav";

export default { title: "Navigation/Segmented nav" };

export function Catalogs() {
  return (
    <SegmentedNav
      label="Catalog"
      options={[
        { id: "public", label: "Public", to: "#public", current: true },
        { id: "organization", label: "Organization", to: "#organization", current: false },
      ]}
    />
  );
}
