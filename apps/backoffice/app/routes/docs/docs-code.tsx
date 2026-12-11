import { type Locale, useLocale } from "@fragno-private/design-system/i18n/locale";
import { Icon } from "@fragno-private/design-system/icon";
import { type ComponentProps, useEffect, useRef, useState } from "react";

const CONFIRMATION_MS = 1_500;

const COPY: Record<Locale, { copy: string; copied: string; languages: Record<string, string> }> = {
  en: { copy: "Copy", copied: "Copied", languages: { sh: "Terminal", text: "Text" } },
  nl: { copy: "Kopiëren", copied: "Gekopieerd", languages: { sh: "Terminal", text: "Tekst" } },
};

/**
 * A code block in the docs, highlighted at build time (vite-docs-mdx.ts). It is headed by its
 * title, or else its language, and copies its code when pressed anywhere, unless the reader is
 * selecting part of it. The header's button copies it too, for the keyboard.
 */
export function DocsCode({
  children,
  "data-language": language,
  "data-title": title,
}: ComponentProps<"pre"> & { "data-language"?: string; "data-title"?: string }) {
  const copy = COPY[useLocale()];
  const codeRef = useRef<HTMLPreElement>(null);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) {
      return undefined;
    }
    const timer = setTimeout(() => {
      setCopied(false);
    }, CONFIRMATION_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [copied]);

  function copyCode() {
    navigator.clipboard
      .writeText(codeRef.current?.textContent?.trimEnd() ?? "")
      .then(() => {
        setCopied(true);
      })
      .catch(() => {
        // Denied clipboard access leaves the block unconfirmed; there is nothing to recover.
      });
  }

  const heading = title ?? (language === undefined ? null : (copy.languages[language] ?? language));
  return (
    <figure
      className="docs-code"
      onClick={() => {
        if (window.getSelection()?.isCollapsed !== false) {
          copyCode();
        }
      }}
    >
      <figcaption className="docs-code-header">
        <span>{heading}</span>
        <button
          type="button"
          aria-live="polite"
          onClick={(event) => {
            // The block's own press copies too; once is enough.
            event.stopPropagation();
            copyCode();
          }}
          className="docs-code-copy"
        >
          <Icon name={copied ? "check" : "copy"} className="size-3.5" />
          {copied ? copy.copied : copy.copy}
        </button>
      </figcaption>
      <pre ref={codeRef}>{children}</pre>
    </figure>
  );
}
