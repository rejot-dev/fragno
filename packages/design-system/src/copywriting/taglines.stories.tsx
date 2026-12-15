import { LandingHeroCopy } from "../components/landing/hero-copy";

export default { title: "Copywriting/Taglines" };

type Candidate = {
  headline: readonly [string, string];
  lede: string;
};

const HERO_CANDIDATES: readonly Candidate[] = [
  {
    headline: ["Enterprise automation", "together with AI"],
    lede: "Leyway turns your processes into workflows that run the same way every time. They get only the access you approve, ask before they act, and record every step.",
  },
  {
    headline: ["From manual", "to automatic work"],
    lede: "Leyway turns your processes into workflows that run the same way every time. They get only the access you approve, ask before they act, and record every step.",
  },
  {
    headline: ["Accelerated automation,", "without the risk"],
    lede: "Leyway turns your processes into workflows that run the same way every time. They get only the access you approve, ask before they act, and record every step.",
  },
  {
    headline: ["Accelerate automation.", "Leave nothing to chance."],
    lede: "Agents find how your enterprise runs and turn it into workflows built from secure, curated building blocks. They run the same way every time, and evolve as your business does.",
  },
  {
    headline: ["Self-evolving workflows.", "Nothing left to chance."],
    lede: "Agents find how your enterprise runs and turn it into workflows built from secure, curated building blocks. Every run is the same; as your business changes, the workflows evolve with it.",
  },
];

/**
 * The hero's headline candidates, each on the hero's dark band in its own type: the landing page
 * sets headings in the body's sans, not the theme's heading font, so this does too.
 */
export function Hero() {
  return (
    <div className="flex flex-col font-sans [--font-heading:var(--font-sans)]">
      {HERO_CANDIDATES.map((candidate) => (
        <section
          key={candidate.headline.join(" ")}
          className="border-b border-[color:var(--bo-charcoal-border)] bg-[var(--bo-charcoal)] py-section text-white last:border-b-0"
        >
          <div className="mx-auto w-full max-w-landing px-page text-center lg:text-left">
            <LandingHeroCopy headline={candidate.headline} lede={candidate.lede} />
          </div>
        </section>
      ))}
    </div>
  );
}
