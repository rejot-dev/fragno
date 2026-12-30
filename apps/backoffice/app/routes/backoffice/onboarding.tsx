import "@leyway/design-system/components.css";

import { AppSetupPage } from "@leyway/design-system/app-preview/app-setup-page";
import { StandalonePageAccount } from "@leyway/design-system/layout/standalone-page";
import {
  NO_JURISDICTION,
  OnboardingStep,
  type OnboardingStepView,
} from "@leyway/design-system/onboarding/onboarding-step";
import { useEffect } from "react";
import {
  data,
  Form,
  redirect,
  type RouterContextProvider,
  useNavigation,
  useRevalidator,
} from "react-router";

import type { PersonalWorkspaceAdministration } from "@/backoffice-runtime/object-registry";
import { getBackofficeMe } from "@/fragno/auth/auth-server";
import { reopenWithBackofficeCredential } from "@/fragno/auth/browser-credential.server";
import type { AnalyticsConsent, BackofficeMeData } from "@/fragno/auth/contracts";
import { useBackofficeSignOut } from "@/fragno/auth/use-backoffice-sign-out";
import { appOnboardingOf } from "@/fragno/onboarding/app-onboarding.server";
import {
  ONBOARDING_QUESTIONS,
  type OnboardingAnswer,
  type UserOnboardingState,
} from "@/fragno/onboarding/contracts";
import { captureBackofficeServerEvent } from "@/posthog.server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import type { Route } from "./+types/onboarding";
import { dashboardPath } from "./dashboard/path";
import { onboardingReturnTo } from "./onboarding-path";

/** The onboarding page opens outside the Backoffice shell, which would open the person's scope. */
async function requireOnboardingPerson(args: {
  request: Request;
  context: Readonly<RouterContextProvider>;
  url: URL;
}): Promise<BackofficeMeData> {
  const authentication = await getBackofficeMe(args.request, args.context);
  if (authentication.status !== "authenticated") {
    throw await reopenWithBackofficeCredential(args, { selection: "preferred" });
  }
  return authentication.me;
}

/**
 * Someone onboarded continues where they were asked to return, or starts in an organization they
 * belong to, or in their own workspace.
 */
function onboardedLandingPath(me: BackofficeMeData, url: URL): string {
  const returnTo = onboardingReturnTo(url);
  if (returnTo) {
    return returnTo;
  }
  const [first] = me.organizations;
  return first ? dashboardPath({ kind: "org", orgSlug: first.organization.slug }) : "/backoffice";
}

function systemAutomations(context: Readonly<RouterContextProvider>) {
  return context.get(BackofficeWorkerContext).runtime.objects.automations.singleton().commands;
}

export async function loader(args: Route.LoaderArgs) {
  const me = await requireOnboardingPerson(args);
  if (me.user.onboardedAt !== null) {
    throw redirect(onboardedLandingPath(me, args.url));
  }
  const state = await systemAutomations(args.context).startUserOnboarding({ userId: me.user.id });
  // The assistant asks the rest of onboarding in the app.
  if (appOnboardingOf(state).status === "open") {
    throw redirect(onboardedLandingPath(me, args.url));
  }
  if (state.status === "asking") {
    // Sent again when the page reloads: a funnel counts people, who each saw the question once.
    captureBackofficeServerEvent(args.context, {
      event: "onboarding_question_shown",
      userId: me.user.id,
      scope: null,
      properties: { question: state.prompt.question },
    });
  }
  return {
    state,
    email: me.user.email,
    // Who the dashboard behind the questions greets.
    name: me.user.name,
    // Asked once, alongside whichever question comes first; Settings, Privacy changes it later.
    askAnalytics: me.user.analyticsConsent === null,
    memberOf: me.organizations.map(({ organization }) => organization.name),
    // Before onboarding fixes it, a fixed jurisdiction means an organization created the account
    // and its workspace.
    workspaceSetUp: me.user.personalScope !== null,
    // Read as the question is shown, so it names who may act in the workspace now.
    administrations:
      state.status === "asking" && state.prompt.question === "administration"
        ? await args.context
            .get(BackofficeWorkerContext)
            .runtime.objects.auth.singleton()
            .commands.listPersonalWorkspaceAdministrations({ userId: me.user.id })
        : [],
  };
}

/** The answer a question's form sent, or null with what to correct when it does not parse. */
function readOnboardingAnswer(
  form: FormData,
): { answer: OnboardingAnswer } | { answer: null; error: string } {
  const invalidName = { answer: null, error: "Enter a name of at most 100 characters." };
  // A form without the field, or with a file in it, answers no question.
  const question = form.get("question");
  switch (typeof question === "string" ? question : "") {
    case "administration": {
      const parsed = ONBOARDING_QUESTIONS.administration.schema.safeParse({
        // Continue sends none; an organization's leave button sends it.
        leave: form.getAll("leave"),
      });
      return parsed.success
        ? { answer: { question: "administration", answer: parsed.data } }
        : { answer: null, error: "Continue, or leave an organization." };
    }
    case "usage": {
      const parsed = ONBOARDING_QUESTIONS.usage.schema.safeParse({ usage: form.get("usage") });
      return parsed.success
        ? { answer: { question: "usage", answer: parsed.data } }
        : { answer: null, error: "Choose how you will use Leyway." };
    }
    case "organization-name": {
      const parsed = ONBOARDING_QUESTIONS["organization-name"].schema.safeParse({
        name: form.get("name"),
      });
      return parsed.success
        ? { answer: { question: "organization-name", answer: parsed.data } }
        : invalidName;
    }
    case "agency-name": {
      const parsed = ONBOARDING_QUESTIONS["agency-name"].schema.safeParse({
        name: form.get("name"),
      });
      return parsed.success
        ? { answer: { question: "agency-name", answer: parsed.data } }
        : invalidName;
    }
    case "client-name": {
      const parsed = ONBOARDING_QUESTIONS["client-name"].schema.safeParse({
        name: form.get("name"),
      });
      return parsed.success
        ? { answer: { question: "client-name", answer: parsed.data } }
        : invalidName;
    }
    case "more-clients": {
      const more = form.get("more");
      const parsed = ONBOARDING_QUESTIONS["more-clients"].schema.safeParse({
        more: more === "true" ? true : more === "false" ? false : more,
      });
      return parsed.success
        ? { answer: { question: "more-clients", answer: parsed.data } }
        : { answer: null, error: "Add another client or finish setting up." };
    }
    case "jurisdiction": {
      const jurisdiction = form.get("jurisdiction");
      const parsed = ONBOARDING_QUESTIONS.jurisdiction.schema.safeParse({
        jurisdiction: jurisdiction === NO_JURISDICTION ? null : jurisdiction,
      });
      return parsed.success
        ? { answer: { question: "jurisdiction", answer: parsed.data } }
        : { answer: null, error: "Choose where your data is kept." };
    }
    default:
      return { answer: null, error: "Answer the question on this page." };
  }
}

export async function action(args: Route.ActionArgs) {
  const me = await requireOnboardingPerson(args);
  if (me.user.onboardedAt !== null) {
    throw redirect(onboardedLandingPath(me, args.url));
  }
  const form = await args.request.formData();
  const read = readOnboardingAnswer(form);
  if (!read.answer) {
    return data({ error: read.error }, { status: 400 });
  }
  // Every question asks while the person has not chosen; the box sends nothing once unticked.
  const consent: AnalyticsConsent | null =
    me.user.analyticsConsent === null
      ? form.get("analyticsConsent") === "granted"
        ? "granted"
        : "denied"
      : null;
  if (consent !== null) {
    await args.context
      .get(BackofficeWorkerContext)
      .runtime.objects.auth.singleton()
      .commands.answerAnalyticsConsent({ userId: me.user.id, consent });
  }
  await systemAutomations(args.context).answerUserOnboarding({
    userId: me.user.id,
    answer: read.answer,
  });
  captureBackofficeServerEvent(args.context, {
    event: "onboarding_question_answered",
    userId: me.user.id,
    scope: null,
    properties: {
      question: read.answer.question,
      // Only choices between fixed options are sent, each on its own question and null on the
      // others; the names people type are not.
      usage: read.answer.question === "usage" ? read.answer.answer.usage : null,
      jurisdiction:
        read.answer.question === "jurisdiction"
          ? (read.answer.answer.jurisdiction ?? NO_JURISDICTION)
          : null,
      // The choice the page's checkbox made, on the one answer that carried it.
      session_recordings_consent: consent,
    },
  });
  // Onboarding continues on this page, which keeps where it returns to.
  throw redirect(`${args.url.pathname}${args.url.search}`);
}

export function meta() {
  return [{ title: "Set up Leyway" }];
}

export default function BackofficeOnboarding({ loaderData, actionData }: Route.ComponentProps) {
  const { state, email, name, askAnalytics, memberOf, administrations, workspaceSetUp } =
    loaderData;
  const navigation = useNavigation();
  const step = onboardingStepView(state, { memberOf, administrations, workspaceSetUp });
  return (
    <AppSetupPage personName={name} account={<OnboardingAccount email={email} />}>
      {step.kind === "setting-up" ? <CheckBackWhileSettingUp /> : null}
      <OnboardingStep
        step={step}
        error={actionData?.error ?? null}
        askAnalytics={askAnalytics}
        form={(fields) => <Form method="post">{fields}</Form>}
        submission={
          navigation.state !== "idle" && navigation.formMethod === "POST"
            ? (navigation.formData ?? null)
            : null
        }
      />
    </AppSetupPage>
  );
}

/** What the page shows for where onboarding stands. */
function onboardingStepView(
  state: UserOnboardingState,
  page: {
    memberOf: readonly string[];
    administrations: readonly PersonalWorkspaceAdministration[];
    workspaceSetUp: boolean;
  },
): OnboardingStepView {
  switch (state.status) {
    case "asking":
      switch (state.prompt.question) {
        case "administration":
          return {
            kind: "administration",
            administrations: page.administrations,
            workspaceSetUp: page.workspaceSetUp,
          };
        case "jurisdiction":
          return { kind: "jurisdiction", memberOf: page.memberOf };
        case "usage":
        case "organization-name":
        case "agency-name":
          return { kind: state.prompt.question };
        case "client-name":
          return { kind: "client-name", client: state.prompt.client };
        case "more-clients":
          return { kind: "more-clients", clients: state.prompt.clients };
        // The app asks these, and the loader sends the person there.
        case "connect-integration":
        case "first-workflow":
          return { kind: "setting-up" };
        default:
          throw new Error("Unsupported onboarding question.", {
            cause: state.prompt satisfies never,
          });
      }
    case "setting-up":
    case "complete":
      return { kind: "setting-up" };
    case "failed":
      return { kind: "failed", message: state.message };
    default:
      throw new Error("Unsupported onboarding state.", { cause: state satisfies never });
  }
}

/** Who is onboarding, who may have signed up with an address they meant not to use. */
function OnboardingAccount({ email }: { email: string }) {
  const { signOut, signingOut } = useBackofficeSignOut();
  return (
    <StandalonePageAccount
      email={email}
      signOut={
        // A link-like button: signing out is a way out of setting up, not one of its steps.
        <button
          type="button"
          disabled={signingOut}
          onClick={signOut}
          className="cursor-pointer text-[var(--bo-muted)] underline underline-offset-2 transition-colors duration-150 hover:text-[var(--bo-fg)] disabled:cursor-not-allowed disabled:opacity-60"
        >
          {signingOut ? "Signing out…" : "Sign out"}
        </button>
      }
    />
  );
}

/** The workflow works on the answer asynchronously, so the page checks back until it moves on. */
function CheckBackWhileSettingUp() {
  const revalidator = useRevalidator();
  useEffect(() => {
    const interval = setInterval(() => {
      if (revalidator.state === "idle") {
        void revalidator.revalidate();
      }
    }, 1_000);
    return () => {
      clearInterval(interval);
    };
  }, [revalidator]);
  return null;
}
