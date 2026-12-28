import { betterAuthClient } from "@/fragno/auth/better-auth.client";
import {
  signUpSourceFields,
  withSignUpSource,
  type SignUpSource,
} from "@/fragno/auth/sign-up-source";

import { buildBackofficeLoginPath } from "./auth-navigation";

type GitHubSignIn = {
  returnTo: string;
  oauthQuery: string | null;
  accessCode: string | null;
  /** Where a person signing up came from; null where nobody signs up from a link. */
  signUpSource: SignUpSource | null;
};

/** What Better Auth is asked for a GitHub sign-in started on a page at `origin`. */
export function gitHubSignInRequest(input: GitHubSignIn, origin: string) {
  const additionalData = {
    ...(input.accessCode === null ? {} : { accessCode: input.accessCode }),
    ...(input.signUpSource === null ? {} : signUpSourceFields(input.signUpSource)),
  };
  return {
    provider: "github" as const,
    callbackURL: new URL(input.returnTo, origin).toString(),
    // GitHub turns away someone it cannot sign up, such as a new person without an access code.
    // They come back to a login page that still knows where they were going and where they came
    // from, so the account they then make keeps its source. An app's sign-in has its own page.
    ...(input.oauthQuery === null
      ? {
          errorCallbackURL: new URL(
            buildBackofficeLoginPath(
              input.signUpSource === null
                ? input.returnTo
                : withSignUpSource(input.returnTo, input.signUpSource),
            ),
            origin,
          ).toString(),
        }
      : { oauth_query: input.oauthQuery }),
    ...(Object.keys(additionalData).length === 0 ? {} : { additionalData }),
  };
}

/**
 * Sends the browser to GitHub. With an OAuth request, Better Auth resumes it after GitHub returns,
 * so the session lands back in the app that asked; without one, it lands on `returnTo`. An access
 * code travels through GitHub in the OAuth state, for a person GitHub signs up.
 */
export async function startGitHubSignIn(input: GitHubSignIn): Promise<void> {
  const result = await betterAuthClient.signIn.social({
    ...gitHubSignInRequest(input, window.location.origin),
    disableRedirect: true,
  });
  if (result.error) {
    throw new Error(result.error.message || "Unable to start GitHub sign-in.");
  }
  if (!result.data?.url) {
    throw new Error("GitHub authorization URL is missing.");
  }
  window.location.assign(result.data.url);
}
