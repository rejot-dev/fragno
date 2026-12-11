import { type Locale, useLocale } from "../i18n/locale";
import { LandingSection } from "./landing-section";

type Belief = { title: string; body: string };

// Placeholder copy for the About page, drawn from what the product already says about itself;
// replace it with the team's own words.
const COPY: Record<
  Locale,
  {
    eyebrow: string;
    headline: string;
    lede: string;
    beliefsTitle: string;
    beliefsIntro: string;
    beliefs: readonly Belief[];
    backingTitle: string;
    backingBody: string;
  }
> = {
  en: {
    eyebrow: "About us",
    headline: "We build automation that businesses can trust.",
    lede: "Leyway turns how a business runs into workflows. You describe the process, agents write it, and it runs the same way every time: deterministic, auditable, and in your control.",
    beliefsTitle: "What we believe.",
    beliefsIntro: "Three ideas shape everything we make.",
    beliefs: [
      {
        title: "Describe it, don't build it",
        body: "People know how their business runs. They should be able to say it in their own words and have it run, without learning a workflow tool first.",
      },
      {
        title: "The same way every time",
        body: "AI writes the workflow; the workflow does the work. What runs is code you can read, so it behaves the same on the hundredth run as on the first.",
      },
      {
        title: "Ask before acting, record every step",
        body: "Automations stop for a person when it matters and keep a trail of everything they did, so you can trust them with real work.",
      },
    ],
    backingTitle: "Backed by Y Combinator.",
    backingBody:
      "Leyway is built by a small team and backed by Y Combinator. We build it on Fragno, our open source framework for full-stack libraries.",
  },
  nl: {
    eyebrow: "Over ons",
    headline: "We bouwen automatisering waar bedrijven op kunnen vertrouwen.",
    lede: "Leyway maakt workflows van de manier waarop een bedrijf draait. Jij beschrijft het proces, agents schrijven het uit, en het draait elke keer op dezelfde manier: voorspelbaar, controleerbaar en onder jouw regie.",
    beliefsTitle: "Waar we in geloven.",
    beliefsIntro: "Drie ideeën bepalen alles wat we maken.",
    beliefs: [
      {
        title: "Beschrijf het, bouw het niet",
        body: "Mensen weten hoe hun bedrijf draait. Ze moeten dat in hun eigen woorden kunnen zeggen en het zo laten draaien, zonder eerst een workflowtool te leren.",
      },
      {
        title: "Elke keer op dezelfde manier",
        body: "AI schrijft de workflow; de workflow doet het werk. Wat draait is code die je kunt lezen, dus het werkt bij de honderdste run precies zoals bij de eerste.",
      },
      {
        title: "Eerst vragen, elke stap vastleggen",
        body: "Automatiseringen wachten op een mens als het ertoe doet en houden bij wat ze allemaal hebben gedaan, zodat je ze echt werk kunt toevertrouwen.",
      },
    ],
    backingTitle: "Gesteund door Y Combinator.",
    backingBody:
      "Leyway wordt gebouwd door een klein team en gesteund door Y Combinator. We bouwen het op Fragno, ons opensourceframework voor full-stack libraries.",
  },
};

/** The About page: what Leyway is for, what it believes, and who backs it. */
export function LandingAbout() {
  const copy = COPY[useLocale()];
  return (
    <div className="space-y-space-800">
      <header>
        <p className="text-sm font-semibold text-[var(--bo-muted)]">{copy.eyebrow}</p>
        <h1 className="mt-space-150 max-w-4xl font-heading text-[clamp(2.5rem,5.5vw,4.75rem)] leading-[1] font-medium tracking-[-0.03em] text-balance">
          {copy.headline}
        </h1>
        <p className="mt-space-300 max-w-2xl text-lg leading-8 text-pretty text-[var(--bo-muted)]">
          {copy.lede}
        </p>
      </header>
      <LandingSection
        id="landing-about-beliefs"
        title={copy.beliefsTitle}
        visual={
          <ul className="grid gap-space-150 md:grid-cols-3">
            {copy.beliefs.map((belief) => (
              <li
                key={belief.title}
                className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-200"
              >
                <h3 className="text-base font-semibold">{belief.title}</h3>
                <p className="mt-space-100 text-sm leading-6 text-pretty text-[var(--bo-muted)]">
                  {belief.body}
                </p>
              </li>
            ))}
          </ul>
        }
      >
        {copy.beliefsIntro}
      </LandingSection>
      <LandingSection id="landing-about-backing" title={copy.backingTitle} visual={null}>
        {copy.backingBody}
      </LandingSection>
    </div>
  );
}
