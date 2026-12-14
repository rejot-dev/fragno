import { createContext, type ReactNode, useContext } from "react";

/**
 * The languages Leyway's public pages are written in. Every public page lives under its language,
 * as `/en/docs` and `/nl/docs`; the app itself is English only.
 */
export const LOCALES = ["en", "nl"] as const;

export type Locale = (typeof LOCALES)[number];

/** Each language's name in that language, as the language switcher offers it. */
export const LOCALE_NAMES: Record<Locale, string> = { en: "English", nl: "Nederlands" };

/** Remembers the language a visitor chose with the switcher, over what their browser prefers. */
export const LOCALE_COOKIE = "leyway-locale";

export function isLocale(value: string): value is Locale {
  return (LOCALES as readonly string[]).includes(value);
}

// Outside the public pages nothing provides a language, and everything there is English.
const LocaleContext = createContext<Locale>("en");

/** Sets the language the public pages' components below it write in. */
export function LocaleProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  return <LocaleContext value={locale}>{children}</LocaleContext>;
}

export function useLocale(): Locale {
  return useContext(LocaleContext);
}

/** The path of a public page in `locale`, from its path without one: `/docs` is `/nl/docs`. */
export function localizedPath(locale: Locale, path: string): string {
  return path === "/" ? `/${locale}` : `/${locale}${path}`;
}

/** Localizes public page paths into the language the page around it is written in. */
export function useLocalizedPath(): (path: string) => string {
  const locale = useLocale();
  return (path) => localizedPath(locale, path);
}

/**
 * A path without its language, and the language, when it is a public page's: `/nl/docs` is
 * `{ locale: "nl", path: "/docs" }`. Null for every other path, such as the app's.
 */
export function splitLocalizedPath(pathname: string): { locale: Locale; path: string } | null {
  const [, first = "", ...rest] = pathname.split("/");
  if (!isLocale(first)) {
    return null;
  }
  return {
    locale: first,
    path: rest.length === 0 || rest.join("/") === "" ? "/" : `/${rest.join("/")}`,
  };
}
