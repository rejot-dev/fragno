import { isLocale, LOCALE_COOKIE, type Locale } from "@fragno-private/design-system/i18n/locale";

/**
 * The language to show a visitor whose URL names none: the one they chose with the switcher, else
 * the first their browser asks for that Leyway is written in, else English.
 */
export function requestLocale(request: Request): Locale {
  return chosenLocale(request) ?? acceptedLocale(request) ?? "en";
}

function chosenLocale(request: Request): Locale | null {
  for (const cookie of (request.headers.get("cookie") ?? "").split(";")) {
    const [name, value] = cookie.trim().split("=");
    if (name === LOCALE_COOKIE && value !== undefined && isLocale(value)) {
      return value;
    }
  }
  return null;
}

// Accept-Language lists languages with optional weights, such as "nl-NL,nl;q=0.9,en;q=0.8".
function acceptedLocale(request: Request): Locale | null {
  const accepted = (request.headers.get("accept-language") ?? "")
    .split(",")
    .map((entry) => {
      const [tag = "", ...parameters] = entry.trim().split(";");
      const weight = parameters.find((parameter) => parameter.trim().startsWith("q="));
      return {
        language: tag.split("-")[0]?.toLowerCase() ?? "",
        weight: weight === undefined ? 1 : Number(weight.trim().slice(2)),
      };
    })
    .filter((entry) => entry.weight > 0)
    .sort((a, b) => b.weight - a.weight);
  return accepted.map((entry) => entry.language).find(isLocale) ?? null;
}
