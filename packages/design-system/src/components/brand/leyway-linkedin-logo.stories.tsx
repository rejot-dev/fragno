import { LeywayLinkedInLogo } from "./leyway-linkedin-logo";

// Framed as a page, unpadded, so the logos start at the frame's corner and screenshot as is.
export default { title: "Brand/LinkedIn logo", tags: ["stable"], parameters: { frame: "page" } };

export function CompanyPage() {
  return (
    <div className="flex gap-space-300">
      <LeywayLinkedInLogo tone="dark" />
      <LeywayLinkedInLogo tone="light" />
    </div>
  );
}
