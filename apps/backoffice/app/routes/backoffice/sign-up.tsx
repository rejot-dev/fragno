import "@leyway/design-system/components.css";

import { Field } from "@leyway/design-system/controls/field";
import { Input } from "@leyway/design-system/controls/input";
import {
  PillArrow,
  PillButton,
  PillButtonLink,
  PillLabel,
} from "@leyway/design-system/controls/pill-button";
import { type Locale, LocaleProvider, useLocale } from "@leyway/design-system/i18n/locale";
import { requestLocale } from "@leyway/design-system/i18n/request-locale";
import { useState } from "react";
import { Form, redirect, useActionData, useLoaderData, useNavigation } from "react-router";
import { z } from "zod";

import { ACCESS_CODE_QUERY_PARAMETER } from "@/fragno/access-codes/access-code";
import type { AccessCodeRejection } from "@/fragno/access-codes/contracts";
import {
  callBetterAuth,
  createBackofficeIdentityChangeHeaders,
  getBackofficeMe,
} from "@/fragno/auth/auth-server";
import { requestEmailVerificationResend } from "@/fragno/auth/email-verification.server";
import {
  BACKOFFICE_PASSWORD_MIN_LENGTH,
  BACKOFFICE_PASSWORD_MAX_LENGTH,
} from "@/fragno/auth/password-policy";
import {
  readSignUpSourceFields,
  readSignUpSourceParameters,
  signUpSourceFields,
  type SignUpSource,
} from "@/fragno/auth/sign-up-source";
import { getBackofficeObjects } from "@/worker-runtime/durable-objects";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import type { Route } from "./+types/sign-up";
import { ACCESS_CODE_ERROR_CONTENT } from "./access-code-errors";
import {
  buildBackofficeLoginPath,
  buildBackofficeSignUpPath,
  readBackofficeReturnTo,
} from "./auth-navigation";
import { AuthAlert, AuthPage, GitHubButton, INK_LINK_CLASS_NAME, OrDivider } from "./auth-page";
import { startGitHubSignIn } from "./github-sign-in";

type BackofficeSignUpAccess =
  | { kind: "open" }
  /** The code from the sign-up link, or "" without one, and why it would not admit an account. */
  | { kind: "access_code"; code: string; rejection: AccessCodeRejection | null };

type BackofficeSignUpLoaderData = {
  locale: Locale;
  returnTo: string;
  access: BackofficeSignUpAccess;
  /** Where the sign-up link said this person came from, reported with the account they make. */
  source: SignUpSource;
};

type BackofficeSignUpActionData =
  | {
      state: "error";
      message: string;
    }
  | {
      state: "verification_required";
      email: string;
      resend: "available" | "accepted";
    };

const COPY: Record<
  Locale,
  {
    metaTitle: string;
    metaDescription: string;
    invalidInput: string;
    invalidInputWithAccessCode: string;
    passwordsDiffer: string;
    signUpFailed: string;
    checkEmailTitle: string;
    checkEmailDescription: (email: string) => string;
    invitedTitle: string;
    invitedDescription: string;
    title: string;
    accessCodeDescription: string;
    description: string;
    signInTitle: string;
    signInDescription: string;
    signIn: string;
    openVerificationLink: string;
    resendAccepted: string;
    continueToSignIn: string;
    requesting: string;
    resendVerification: string;
    invitationCode: string;
    changeCode: string;
    accessCode: string;
    accessCodeHint: string;
    email: string;
    emailPlaceholder: string;
    password: string;
    passwordHint: string;
    confirmPassword: string;
    confirmPasswordHint: string;
    verificationNotice: string;
    creatingAccount: string;
    createAccount: string;
    redirecting: string;
    signUpWithGitHub: string;
    gitHubStartFailed: string;
    gitHubRetry: string;
  }
> = {
  en: {
    metaTitle: "Leyway Sign Up",
    metaDescription: "Create a Leyway account.",
    invalidInput: "Enter a valid email and a password with at least 8 characters.",
    invalidInputWithAccessCode:
      "Enter your access code, a valid email, and a password with at least 8 characters.",
    passwordsDiffer: "Passwords do not match.",
    signUpFailed: "Unable to create an account.",
    checkEmailTitle: "Check your email",
    checkEmailDescription: (email) => `A verification link is being delivered to ${email}.`,
    invitedTitle: "Accept your invitation",
    invitedDescription:
      "Your invitation is ready. Choose an email and password, or continue with GitHub.",
    title: "Create an account",
    accessCodeDescription:
      "Leyway is invitation-only for now. Use the access code from your invitation.",
    description: "Choose an email and password, or continue with GitHub.",
    signInTitle: "Already have an account?",
    signInDescription: "Sign in to pick up where you left off.",
    signIn: "Sign in",
    openVerificationLink:
      "Open the link in the email before signing in. Delivery is retried automatically if the email provider is temporarily unavailable.",
    resendAccepted: "If this unverified account exists, a new email will be sent.",
    continueToSignIn: "Continue to sign in",
    requesting: "Requesting…",
    resendVerification: "Resend verification email",
    invitationCode: "Invitation code",
    changeCode: "Change",
    accessCode: "Access code",
    accessCodeHint: "From your invitation link, or as an administrator gave it to you.",
    email: "Work email",
    emailPlaceholder: "team@example.com",
    password: "Create password",
    passwordHint: "At least 8 characters.",
    confirmPassword: "Confirm password",
    confirmPasswordHint: "Re-type to confirm.",
    verificationNotice: "Email verification may be required before signing in.",
    creatingAccount: "Creating account…",
    createAccount: "Create account",
    redirecting: "Redirecting…",
    signUpWithGitHub: "Sign up with GitHub",
    gitHubStartFailed: "GitHub sign-up could not be started",
    gitHubRetry: "Try GitHub again in a moment.",
  },
  nl: {
    metaTitle: "Account aanmaken bij Leyway",
    metaDescription: "Maak een Leyway-account aan.",
    invalidInput: "Vul een geldig e-mailadres in en een wachtwoord van minstens 8 tekens.",
    invalidInputWithAccessCode:
      "Vul je toegangscode in, een geldig e-mailadres en een wachtwoord van minstens 8 tekens.",
    passwordsDiffer: "De wachtwoorden komen niet overeen.",
    signUpFailed: "Het account kon niet worden aangemaakt.",
    checkEmailTitle: "Check je e-mail",
    checkEmailDescription: (email) => `We sturen een bevestigingslink naar ${email}.`,
    invitedTitle: "Accepteer je uitnodiging",
    invitedDescription:
      "Je uitnodiging staat klaar. Kies een e-mailadres en wachtwoord, of ga verder met GitHub.",
    title: "Account aanmaken",
    accessCodeDescription:
      "Leyway is voorlopig alleen op uitnodiging. Gebruik de toegangscode uit je uitnodiging.",
    description: "Kies een e-mailadres en wachtwoord, of ga verder met GitHub.",
    signInTitle: "Heb je al een account?",
    signInDescription: "Log in en ga verder waar je gebleven was.",
    signIn: "Inloggen",
    openVerificationLink:
      "Open de link in de e-mail voordat je inlogt. Is de e-mailprovider tijdelijk niet bereikbaar, dan proberen we het vanzelf opnieuw.",
    resendAccepted: "Als dit niet-bevestigde account bestaat, sturen we een nieuwe e-mail.",
    continueToSignIn: "Verder naar inloggen",
    requesting: "Aanvragen…",
    resendVerification: "Bevestigingsmail opnieuw sturen",
    invitationCode: "Uitnodigingscode",
    changeCode: "Wijzigen",
    accessCode: "Toegangscode",
    accessCodeHint: "Uit je uitnodigingslink, of zoals een beheerder hem je gaf.",
    email: "Werk-e-mailadres",
    emailPlaceholder: "team@voorbeeld.nl",
    password: "Kies een wachtwoord",
    passwordHint: "Minstens 8 tekens.",
    confirmPassword: "Bevestig wachtwoord",
    confirmPasswordHint: "Typ het nog een keer.",
    verificationNotice:
      "Mogelijk moet je eerst je e-mailadres bevestigen voordat je kunt inloggen.",
    creatingAccount: "Account aanmaken…",
    createAccount: "Account aanmaken",
    redirecting: "Doorsturen…",
    signUpWithGitHub: "Aanmelden met GitHub",
    gitHubStartFailed: "Aanmelden met GitHub kon niet worden gestart",
    gitHubRetry: "Probeer GitHub zo opnieuw.",
  },
};

const passwordSignUpFields = {
  intent: z.literal("sign_up"),
  email: z.string().trim().toLowerCase().pipe(z.email().max(191)),
  password: z.string().min(BACKOFFICE_PASSWORD_MIN_LENGTH).max(BACKOFFICE_PASSWORD_MAX_LENGTH),
  confirmPassword: z.string().min(1),
};

const resendFields = {
  intent: z.literal("resend"),
  email: z.string().trim().toLowerCase().pipe(z.email().max(191)),
};

const accessCodeSignUpActionInputSchema = z.discriminatedUnion("intent", [
  z.object({ ...passwordSignUpFields, accessCode: z.string().trim().min(1) }),
  z.object(resendFields),
]);

const openSignUpActionInputSchema = z.discriminatedUnion("intent", [
  z.object(passwordSignUpFields),
  z.object(resendFields),
]);

function buildBackofficeAccessCodeSignUpPath(returnTo: string, code: string): string {
  const url = new URL(buildBackofficeSignUpPath(returnTo), "http://localhost");
  url.searchParams.set(ACCESS_CODE_QUERY_PARAMETER, code);
  return `${url.pathname}${url.search}`;
}

export async function loader({ request, context, url }: Route.LoaderArgs) {
  const returnTo = readBackofficeReturnTo(url);
  const me = await getBackofficeMe(request, context);
  if (me.status === "authenticated") {
    return redirect(returnTo);
  }
  const locale = requestLocale(request);
  const source = readSignUpSourceParameters(url.searchParams);

  const { signUpAccessCodesRequired } = context.get(BackofficeWorkerContext).runtime.config;
  if (!signUpAccessCodesRequired) {
    return {
      locale,
      returnTo,
      access: { kind: "open" },
      source,
    } satisfies BackofficeSignUpLoaderData;
  }
  const code = url.searchParams.get(ACCESS_CODE_QUERY_PARAMETER)?.trim() ?? "";
  // Checking the link's code first tells people it will not work before they fill in the form.
  const check =
    code === ""
      ? null
      : await getBackofficeObjects(context).otp.singleton().commands.checkAccessCode({ code });
  return {
    locale,
    returnTo,
    access: { kind: "access_code", code, rejection: check?.ok === false ? check.reason : null },
    source,
  } satisfies BackofficeSignUpLoaderData;
}

export async function action({ request, context, url }: Route.ActionArgs) {
  const formData = await request.formData();
  const fields = Object.fromEntries(formData);
  const returnTo = readBackofficeReturnTo(url);
  const { signUpAccessCodesRequired } = context.get(BackofficeWorkerContext).runtime.config;
  const copy = COPY[requestLocale(request)];
  const input = (
    signUpAccessCodesRequired ? accessCodeSignUpActionInputSchema : openSignUpActionInputSchema
  ).safeParse(fields);
  if (!input.success) {
    return {
      state: "error",
      message: signUpAccessCodesRequired ? copy.invalidInputWithAccessCode : copy.invalidInput,
    } satisfies BackofficeSignUpActionData;
  }

  if (input.data.intent === "resend") {
    const resend = await requestEmailVerificationResend({
      request,
      context,
      email: input.data.email,
    });
    return resend.status === "accepted"
      ? ({
          state: "verification_required",
          email: resend.email,
          resend: "accepted",
        } satisfies BackofficeSignUpActionData)
      : ({ state: "error", message: resend.message } satisfies BackofficeSignUpActionData);
  }

  if (input.data.password !== input.data.confirmPassword) {
    return {
      state: "error",
      message: copy.passwordsDiffer,
    } satisfies BackofficeSignUpActionData;
  }

  try {
    const response = await callBetterAuth(request, context, "/sign-up/email", {
      method: "POST",
      body: JSON.stringify({
        name: input.data.email.split("@", 1)[0] || input.data.email,
        email: input.data.email,
        password: input.data.password,
        ...("accessCode" in input.data ? { accessCode: input.data.accessCode } : {}),
        ...signUpSourceFields(readSignUpSourceFields(fields)),
        callbackURL: buildBackofficeLoginPath(returnTo),
      }),
    });
    if (!response.ok) {
      const error = (await response.json().catch(() => null)) as { message?: string } | null;
      return {
        state: "error",
        message: error?.message || copy.signUpFailed,
      } satisfies BackofficeSignUpActionData;
    }
    if (response.headers.has("set-cookie")) {
      return redirect(returnTo, {
        headers: createBackofficeIdentityChangeHeaders(request, response),
      });
    }
    return {
      state: "verification_required",
      email: input.data.email,
      resend: "available",
    } satisfies BackofficeSignUpActionData;
  } catch (error) {
    return {
      state: "error",
      message: error instanceof Error ? error.message : copy.signUpFailed,
    } satisfies BackofficeSignUpActionData;
  }
}

export function meta({ loaderData }: Route.MetaArgs) {
  const copy = COPY[loaderData?.locale ?? "en"];
  return [{ title: copy.metaTitle }, { name: "description", content: copy.metaDescription }];
}

export default function BackofficeSignUpPage() {
  const { locale } = useLoaderData<BackofficeSignUpLoaderData>();
  return (
    <LocaleProvider locale={locale}>
      <BackofficeSignUp />
    </LocaleProvider>
  );
}

function BackofficeSignUp() {
  const locale = useLocale();
  const copy = COPY[locale];
  const { returnTo, access, source } = useLoaderData<BackofficeSignUpLoaderData>();
  const actionData = useActionData<BackofficeSignUpActionData>();
  const navigation = useNavigation();
  const [accessCode, setAccessCode] = useState(access.kind === "access_code" ? access.code : "");
  // A link whose code works is an invitation; its code stays out of the way unless changed.
  const invited = access.kind === "access_code" && access.code !== "" && access.rejection === null;
  const [changingCode, setChangingCode] = useState(false);
  const [githubPending, setGithubPending] = useState(false);
  const [githubError, setGithubError] = useState<string | null>(null);
  const verificationRequired = actionData?.state === "verification_required" ? actionData : null;
  const signUpError = actionData?.state === "error" ? actionData.message : null;
  const submittedIntent = navigation.formData?.get("intent");
  const signUpPending = navigation.state === "submitting" && submittedIntent !== "resend";
  const resendPending = navigation.state === "submitting" && submittedIntent === "resend";
  const linkRejection =
    access.kind === "access_code" && access.rejection !== null
      ? ACCESS_CODE_ERROR_CONTENT[locale][`access_code_${access.rejection}`]
      : null;
  const signUpPath =
    access.kind === "access_code" && access.code !== ""
      ? buildBackofficeAccessCodeSignUpPath(returnTo, access.code)
      : buildBackofficeSignUpPath(returnTo);
  const showsAccessCodeField = access.kind === "access_code" && !(invited && !changingCode);

  const signUpWithGitHub = async () => {
    setGithubPending(true);
    setGithubError(null);
    try {
      await startGitHubSignIn({
        returnTo,
        oauthQuery: null,
        accessCode: access.kind === "access_code" ? accessCode.trim() : null,
        signUpSource: source,
      });
    } catch (error) {
      setGithubError(error instanceof Error ? error.message : copy.gitHubRetry);
      setGithubPending(false);
    }
  };

  return (
    <AuthPage
      title={verificationRequired ? copy.checkEmailTitle : invited ? copy.invitedTitle : copy.title}
      description={
        verificationRequired
          ? copy.checkEmailDescription(verificationRequired.email)
          : invited
            ? copy.invitedDescription
            : access.kind === "access_code"
              ? copy.accessCodeDescription
              : copy.description
      }
      alternative={
        verificationRequired
          ? null
          : {
              title: copy.signInTitle,
              description: copy.signInDescription,
              label: copy.signIn,
              to: buildBackofficeLoginPath(returnTo),
            }
      }
    >
      {verificationRequired ? (
        <>
          <p className="text-sm leading-6 text-pretty text-[var(--bo-muted)]">
            {copy.openVerificationLink}
          </p>
          {verificationRequired.resend === "accepted" ? (
            <p role="status" className="text-xs text-[var(--bo-fg)]">
              {copy.resendAccepted}
            </p>
          ) : null}
          <PillButtonLink
            to={buildBackofficeLoginPath(returnTo)}
            variant="outlined"
            size="default"
            ring={true}
            className="w-full"
          >
            <PillLabel>{copy.continueToSignIn}</PillLabel>
            <PillArrow />
          </PillButtonLink>
          <Form method="post" action={buildBackofficeSignUpPath(returnTo)}>
            <input type="hidden" name="intent" value="resend" />
            <input type="hidden" name="email" value={verificationRequired.email} />
            <PillButton
              type="submit"
              disabled={resendPending}
              variant="outlined"
              size="default"
              ring={false}
              className="w-full"
            >
              <PillLabel>{resendPending ? copy.requesting : copy.resendVerification}</PillLabel>
            </PillButton>
          </Form>
        </>
      ) : (
        <>
          <Form method="post" action={signUpPath} className="space-y-space-150">
            {Object.entries(signUpSourceFields(source)).map(([name, value]) => (
              <input key={name} type="hidden" name={name} value={value} />
            ))}
            {linkRejection ? (
              <AuthAlert title={linkRejection.title} message={linkRejection.message} />
            ) : null}
            {access.kind === "access_code" && !showsAccessCodeField ? (
              <div className="flex items-center justify-between gap-space-100 rounded-[10px] border border-[color:var(--bo-border)] bg-[color-mix(in_srgb,var(--bo-fg)_4%,var(--bo-panel))] px-space-150 py-space-100">
                <input type="hidden" name="accessCode" value={accessCode} />
                <div className="min-w-0">
                  <p className="text-xs text-[var(--bo-muted)]">{copy.invitationCode}</p>
                  <p className="truncate font-mono text-sm text-[var(--bo-fg)]">{accessCode}</p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    setChangingCode(true);
                  }}
                  className={`text-xs ${INK_LINK_CLASS_NAME}`}
                >
                  {copy.changeCode}
                </button>
              </div>
            ) : null}
            {showsAccessCodeField ? (
              <Field label={copy.accessCode} description={copy.accessCodeHint}>
                <Input
                  name="accessCode"
                  value={accessCode}
                  onChange={(event) => {
                    setAccessCode(event.target.value);
                  }}
                  required
                  autoComplete="off"
                  autoFocus
                  spellCheck={false}
                  placeholder="ABCD2345EFGH6789"
                  className="w-full font-mono uppercase"
                />
              </Field>
            ) : null}
            <Field label={copy.email}>
              <Input
                type="email"
                name="email"
                autoComplete="username"
                autoFocus={!showsAccessCodeField}
                required
                placeholder={copy.emailPlaceholder}
                className="w-full"
              />
            </Field>
            <Field label={copy.password} description={copy.passwordHint}>
              <Input
                type="password"
                name="password"
                autoComplete="new-password"
                required
                placeholder="••••••••"
                className="w-full"
              />
            </Field>
            <Field label={copy.confirmPassword} description={copy.confirmPasswordHint}>
              <Input
                type="password"
                name="confirmPassword"
                autoComplete="new-password"
                required
                placeholder="••••••••"
                className="w-full"
              />
            </Field>
            {signUpError ? (
              <p role="alert" className="text-xs text-red-600">
                {signUpError}
              </p>
            ) : (
              <p className="text-xs text-[var(--bo-muted-2)]">{copy.verificationNotice}</p>
            )}
            <PillButton
              type="submit"
              name="intent"
              value="sign_up"
              disabled={signUpPending}
              variant="outlined"
              size="default"
              ring={true}
              className="w-full"
            >
              <PillLabel>{signUpPending ? copy.creatingAccount : copy.createAccount}</PillLabel>
              <PillArrow />
            </PillButton>
          </Form>
          <OrDivider />
          <GitHubButton
            label={githubPending ? copy.redirecting : copy.signUpWithGitHub}
            disabled={githubPending || (access.kind === "access_code" && accessCode.trim() === "")}
            onClick={() => void signUpWithGitHub()}
          />
          {githubError ? <AuthAlert title={copy.gitHubStartFailed} message={githubError} /> : null}
        </>
      )}
    </AuthPage>
  );
}
