import openaiUrl from "@leyway/design-system/connection-icons/openai.svg?url";
import { type Locale, useLocale } from "@leyway/design-system/i18n/locale";
import { Icon } from "@leyway/design-system/icon";

import claudeUrl from "./assistant-icons/claude.svg?url";
import deepseekUrl from "./assistant-icons/deepseek.svg?url";
import geminiUrl from "./assistant-icons/gemini.svg?url";
import metaUrl from "./assistant-icons/meta.svg?url";
import mistralUrl from "./assistant-icons/mistral.svg?url";
import perplexityUrl from "./assistant-icons/perplexity.svg?url";

// The logos other than OpenAI's are Simple Icons' (simpleicons.org), each in its brand's color.
const ASSISTANTS: readonly { name: string; logo: string }[] = [
  { name: "ChatGPT", logo: openaiUrl },
  { name: "Claude", logo: claudeUrl },
  { name: "Gemini", logo: geminiUrl },
  { name: "Meta AI", logo: metaUrl },
  { name: "Perplexity", logo: perplexityUrl },
  { name: "Mistral", logo: mistralUrl },
  { name: "DeepSeek", logo: deepseekUrl },
];

const COMPANY_DATA: Record<Locale, string> = { en: "Company data", nl: "Bedrijfsgegevens" };

const CAPTION: Record<Locale, string> = {
  en: "Company data flows to every assistant people bring to work, each from a different provider.",
  nl: "Bedrijfsgegevens stromen naar elke assistent die mensen meenemen naar hun werk, elk van een andere aanbieder.",
};

/**
 * Company data, with a line from it to each of the assistants people bring to work. Built from divs
 * and spans, because the post's styles space every paragraph and list inside it.
 *
 * From `sm` up the assistants stand in one row of equal columns, and a line runs to each. On a
 * phone they wrap over several rows, where lines could not find them, so one arrow points down at
 * them all.
 */
export function BlogAssistantIcons() {
  const locale = useLocale();
  return (
    <figure className="my-space-600">
      <div className="mx-auto max-w-[42rem]">
        <div className="flex justify-center">
          <span className="flex items-center gap-space-100 rounded-full border border-[var(--bo-border)] bg-[var(--bo-panel)] py-space-100 pr-space-200 pl-space-150 text-sm font-semibold text-[var(--bo-fg)]">
            <Icon
              name="database"
              className="size-[1rem] shrink-0 text-[color-mix(in_srgb,var(--bo-ink)_50%,transparent)]"
            />
            {COMPANY_DATA[locale]}
          </span>
        </div>
        {/* One unit a column: each line leaves the middle of the top and arrives over the middle of
            its column, straight down, where its arrowhead sits. The drawing stretches with the
            row, so the strokes are kept from stretching with it. */}
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${ASSISTANTS.length} 1`}
          preserveAspectRatio="none"
          className="hidden h-[4.5rem] w-full text-[color-mix(in_srgb,var(--bo-ink)_30%,transparent)] sm:block"
        >
          {ASSISTANTS.map((assistant, index) => {
            const from = ASSISTANTS.length / 2;
            const to = index + 0.5;
            return (
              <path
                key={assistant.name}
                d={`M${from} 0C${from} 0.6 ${to} 0.4 ${to} 1`}
                fill="none"
                stroke="currentColor"
                strokeWidth="1.5"
                vectorEffect="non-scaling-stroke"
              />
            );
          })}
        </svg>
        <div className="flex justify-center py-space-200 text-[color-mix(in_srgb,var(--bo-ink)_30%,transparent)] sm:hidden">
          <Icon name="arrow-down" className="size-[1.25rem]" />
        </div>
        <div className="flex flex-wrap justify-center gap-x-space-300 gap-y-space-200 sm:grid sm:grid-cols-7 sm:gap-0">
          {ASSISTANTS.map((assistant) => (
            <div key={assistant.name} className="flex w-[4.5rem] flex-col items-center sm:w-auto">
              <Icon
                name="chevron-down"
                className="-mt-space-100 hidden size-[1rem] text-[color-mix(in_srgb,var(--bo-ink)_30%,transparent)] sm:block"
              />
              <span className="flex size-[3.5rem] items-center justify-center rounded-xl border border-[var(--bo-border)] bg-[var(--bo-panel)]">
                {/* Named by the label under it. */}
                <img src={assistant.logo} alt="" className="size-[1.75rem]" />
              </span>
              <span className="mt-space-100 text-xs leading-snug text-[var(--bo-muted)]">
                {assistant.name}
              </span>
            </div>
          ))}
        </div>
      </div>
      <figcaption className="mt-space-300 text-center text-xs leading-relaxed text-[var(--bo-muted)]">
        {CAPTION[locale]}
      </figcaption>
    </figure>
  );
}
