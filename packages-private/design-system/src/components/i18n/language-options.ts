import { useLocation } from "react-router";

import {
  LOCALE_COOKIE,
  LOCALE_NAMES,
  LOCALES,
  type Locale,
  localizedPath,
  splitLocalizedPath,
  useLocale,
} from "./locale";

// A year: the choice should outlast the visit, and a visitor can always switch back.
const COOKIE_MAX_AGE_SECONDS = 365 * 24 * 60 * 60;

export type LanguageOption = {
  locale: Locale;
  name: string;
  current: boolean;
  /** The page the visitor is on, in this language. */
  to: string;
  /** Remembers the choice, so pages without a language in their path follow it too. */
  choose: () => void;
};

/**
 * The languages a visitor can switch the page they are on to. A public page opens in the chosen
 * language at its own path, `/nl/docs` for `/en/docs`. Pages without a language in their path, such
 * as logging in, stay where they are: their loaders read the remembered choice, and navigating to
 * the same URL runs them again.
 */
export function useLanguageOptions(): readonly LanguageOption[] {
  const current = useLocale();
  const { pathname, search, hash } = useLocation();
  const localized = splitLocalizedPath(pathname);
  return LOCALES.map((locale) => ({
    locale,
    name: LOCALE_NAMES[locale],
    current: locale === current,
    to: `${localized === null ? pathname : localizedPath(locale, localized.path)}${search}${hash}`,
    choose: () => {
      document.cookie = `${LOCALE_COOKIE}=${locale}; Path=/; Max-Age=${COOKIE_MAX_AGE_SECONDS}; SameSite=Lax`;
    },
  }));
}
