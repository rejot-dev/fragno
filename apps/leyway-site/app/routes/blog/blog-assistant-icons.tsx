import openaiUrl from "@leyway/design-system/connection-icons/openai.svg?url";
import { type Locale, useLocale } from "@leyway/design-system/i18n/locale";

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

const CAPTION: Record<Locale, string> = {
  en: "Some of the assistants people bring to work, each from a different provider.",
  nl: "Enkele assistenten die mensen meenemen naar hun werk, elk van een andere aanbieder.",
};

/**
 * The assistants people bring to work, as a row of logos. Built from divs and spans, because the
 * post's styles space every paragraph and list inside it.
 */
export function BlogAssistantIcons() {
  const locale = useLocale();
  return (
    <figure className="my-space-600">
      <div className="flex flex-wrap justify-center gap-x-space-300 gap-y-space-200">
        {ASSISTANTS.map((assistant) => (
          <div key={assistant.name} className="flex w-[4.5rem] flex-col items-center">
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
      <figcaption className="mt-space-300 text-center text-xs leading-relaxed text-[var(--bo-muted)]">
        {CAPTION[locale]}
      </figcaption>
    </figure>
  );
}
