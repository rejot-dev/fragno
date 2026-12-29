import { NewerBuildBanner } from "./newer-build-banner";

export default { title: "Feedback/Newer build banner" };

// Above a page, as Backoffice shows it: the Pages/Dashboard story "Superseded" shows it there.
export function Default() {
  return <NewerBuildBanner onReload={() => undefined} />;
}
