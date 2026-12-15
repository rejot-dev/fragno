import niklasKorsUrl from "../../team-portraits/niklas-kors.webp?url";
import wilcoKruijerUrl from "../../team-portraits/wilco-kruijer.webp?url";

// Each person lifted off their own photo's background (macOS Vision's subject lifting), cropped to
// head and shoulders in a square, so they can stand on a plain white ground.
const TEAM_MEMBERS = {
  "niklas-kors": { url: niklasKorsUrl, name: "Niklas Kors" },
  "wilco-kruijer": { url: wilcoKruijerUrl, name: "Wilco Kruijer" },
} as const;

/**
 * A team member on white in a circle, like a studio headshot, with their name and role centered
 * under them. The page's ground is near white too, so a purple ring round the photo draws the circle
 * out. The ring runs from pale lavender at the top left to a soft tint of the mark's purple at the
 * bottom right, lit from where the shadow says the light comes. It fills its parent's width.
 */
export function LandingTeamMember({
  person,
  role,
}: {
  person: keyof typeof TEAM_MEMBERS;
  role: string;
}) {
  const { url, name } = TEAM_MEMBERS[person];
  return (
    <figure>
      {/* A border cannot take a gradient, so the ring is the gradient showing round the photo laid
          space-100 inside it. */}
      <div className="rounded-full bg-[linear-gradient(135deg,#ece4ff,color-mix(in_srgb,var(--bo-brand-purple)_50%,#ffffff))] p-space-100">
        {/* A faint warm light on the backdrop behind their head, up and to the left where the shadow
            says the light comes from, fading to white at the rim. */}
        <div className="relative aspect-square w-full overflow-hidden rounded-full bg-[radial-gradient(circle_at_42%_32%,#fff5e8_0%,#ffffff_40%,#efe9fa_100%)]">
          {/* The caption names them, so the photo adds nothing for a screen reader. The shadow follows
            their outline, the cutout being transparent around them, and falls softly down and to
            the right onto the white, as if they stood in front of a backdrop. */}
          <img
            src={url}
            alt=""
            width={800}
            height={800}
            loading="lazy"
            decoding="async"
            className="absolute inset-0 size-full drop-shadow-[0.75rem_0.5rem_1.25rem_rgb(17_24_39/0.12)]"
          />
        </div>
      </div>
      <figcaption className="mt-space-200 text-center">
        <span className="block text-lg font-semibold">{name}</span>
        <span className="block text-sm text-[var(--bo-muted)]">{role}</span>
      </figcaption>
    </figure>
  );
}
