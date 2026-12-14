import { LeywayLinkedInBanner } from "./leyway-linkedin-banner";

// Framed as a page, unpadded, so the banner starts at the frame's corner and screenshots as is,
// at a device scale factor of 2 (LeywayLinkedInBanner).
export default { title: "Brand/LinkedIn banner", tags: ["stable"], parameters: { frame: "page" } };

export function CompanyPage() {
  return <LeywayLinkedInBanner page="company" />;
}

export function ProfilePage() {
  return <LeywayLinkedInBanner page="profile" />;
}
