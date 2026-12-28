/**
 * Where someone came from before they signed up, as the landing site read it and the sign-up link
 * carried it. The browser supplies it, so it is only ever a label for analytics: nothing is decided
 * by it.
 */
export type SignUpSource = {
  /** The site they arrived at the landing site from, such as `www.linkedin.com`. */
  referringDomain: string | null;
  /** The `utm_source` of the link they arrived by. */
  utmSource: string | null;
};

// The landing site writes these on its sign-up links; `apps/leyway-site/app/analytics.tsx` names
// them too.
const REFERRING_DOMAIN_PARAMETER = "ref";
const UTM_SOURCE_PARAMETER = "utm_source";

// Sign-up sends the source beside its own fields, in the request body or the OAuth state.
const REFERRING_DOMAIN_FIELD = "signUpReferringDomain";
const UTM_SOURCE_FIELD = "signUpUtmSource";

/** A label short enough to report, or null for anything else a browser may send. */
function readLabel(value: unknown): string | null {
  const label = typeof value === "string" ? value.trim().slice(0, 200) : "";
  return label === "" ? null : label;
}

/** Reads the source from the sign-up page's URL. */
export function readSignUpSourceParameters(parameters: URLSearchParams): SignUpSource {
  return {
    referringDomain: readLabel(parameters.get(REFERRING_DOMAIN_PARAMETER)),
    utmSource: readLabel(parameters.get(UTM_SOURCE_PARAMETER)),
  };
}

/**
 * Reads the source from the page someone was sent to sign in from. The landing site's links into
 * the app carry it, and a visitor without an account who follows one arrives at the login page
 * with that link as where to return.
 */
export function readReturnToSignUpSource(returnTo: string): SignUpSource {
  return readSignUpSourceParameters(new URL(returnTo, "http://localhost").searchParams);
}

/**
 * Adds the source to a path of the sign-up page, as the landing site's link does. The page's form
 * posts there, so the source is still in the URL when the page comes back with an error.
 */
export function withSignUpSource(path: string, source: SignUpSource): string {
  const url = new URL(path, "http://localhost");
  if (source.referringDomain !== null) {
    url.searchParams.set(REFERRING_DOMAIN_PARAMETER, source.referringDomain);
  }
  if (source.utmSource !== null) {
    url.searchParams.set(UTM_SOURCE_PARAMETER, source.utmSource);
  }
  return `${url.pathname}${url.search}`;
}

/** The fields that carry a source through a sign-up request; an unknown part is left out. */
export function signUpSourceFields(source: SignUpSource): Record<string, string> {
  return {
    ...(source.referringDomain === null
      ? {}
      : { [REFERRING_DOMAIN_FIELD]: source.referringDomain }),
    ...(source.utmSource === null ? {} : { [UTM_SOURCE_FIELD]: source.utmSource }),
  };
}

/** Reads the source back from whatever carried a sign-up's fields. */
export function readSignUpSourceFields(carrier: unknown): SignUpSource {
  const fields: Record<string, unknown> =
    carrier !== null && typeof carrier === "object" ? { ...carrier } : {};
  return {
    referringDomain: readLabel(fields[REFERRING_DOMAIN_FIELD]),
    utmSource: readLabel(fields[UTM_SOURCE_FIELD]),
  };
}
