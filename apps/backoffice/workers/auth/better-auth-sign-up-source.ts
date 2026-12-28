import type { BetterAuthOptions } from "better-auth";
import { getOAuthState } from "better-auth/api";
import { z } from "zod";

import { readSignUpSourceFields, type SignUpSource } from "@/fragno/auth/sign-up-source";

type ValidateUserInfo = NonNullable<NonNullable<BetterAuthOptions["user"]>["validateUserInfo"]>;

/** How an account came to be, for the report of its creation. */
export type SignUp = SignUpSource & {
  /** Better Auth's name for the way in, such as `email-password` or `oauth`. */
  method: string;
};

/**
 * Notes how each account is being created, then lets `admit` decide whether it may be. Better Auth
 * calls this just before it creates any user, the one place that sees every sign-up method and what
 * its request carried: password sign-up carries the source in its body, OAuth in its state.
 */
export function createSignUpRecorder(input: {
  record: (email: string, signUp: SignUp) => void;
  admit: ValidateUserInfo | null;
}): ValidateUserInfo {
  return async function recordSignUp(info, context) {
    const rejection = await input.admit?.(info, context);
    if (rejection !== undefined || info.source.action !== "create-user") {
      return rejection;
    }
    // Better Auth creates every user with an address, already normalized.
    const email = z.string().min(1).parse(info.user.email);
    const carrier = info.source.method === "oauth" ? await getOAuthState() : context.body;
    input.record(email, { method: info.source.method, ...readSignUpSourceFields(carrier) });
    return undefined;
  };
}
