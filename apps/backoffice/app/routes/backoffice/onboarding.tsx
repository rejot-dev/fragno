import "@leyway/design-system/components.css";

import { AppSetupPage } from "@leyway/design-system/app-preview/app-setup-page";
import { Button } from "@leyway/design-system/controls/button";
import { Checkbox } from "@leyway/design-system/controls/checkbox";
import { Field } from "@leyway/design-system/controls/field";
import { Input } from "@leyway/design-system/controls/input";
import { RadioCards } from "@leyway/design-system/controls/radio-cards";
import { Callout } from "@leyway/design-system/feedback/callout";
import { PaneSpinner } from "@leyway/design-system/feedback/pane-message";
import { useAppOrigins } from "@leyway/design-system/layout/app-origins";
import { StandalonePageAccount } from "@leyway/design-system/layout/standalone-page";
import { useEffect, useState, type ReactNode } from "react";
import {
  data,
  Form,
  redirect,
  type RouterContextProvider,
  useLoaderData,
  useNavigation,
  useRevalidator,
} from "react-router";

import type { PersonalWorkspaceAdministration } from "@/backoffice-runtime/object-registry";
import { getBackofficeMe } from "@/fragno/auth/auth-server";
import { reopenWithBackofficeCredential } from "@/fragno/auth/browser-credential.server";
import type { AnalyticsConsent, BackofficeMeData } from "@/fragno/auth/contracts";
import { useBackofficeSignOut } from "@/fragno/auth/use-backoffice-sign-out";
import {
  ONBOARDING_QUESTIONS,
  type OnboardingAnswer,
  type OnboardingAnswerTo,
  type OnboardingPrompt,
  type OnboardingQuestion,
  type UserOnboardingState,
} from "@/fragno/onboarding/contracts";
import { captureBackofficeServerEvent } from "@/posthog.server";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import type { Route } from "./+types/onboarding";
import { dashboardPath } from "./dashboard/path";
import { onboardingReturnTo } from "./onboarding-path";

// A form cannot submit null, so "no preference" has a value of its own.
const NO_JURISDICTION = "anywhere";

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
  const { state, email, memberOf, administrations, workspaceSetUp } = loaderData;
  return (
    <AppSetupPage account={<OnboardingAccount email={email} />}>
      <OnboardingStep
        state={state}
        memberOf={memberOf}
        administrations={administrations}
        workspaceSetUp={workspaceSetUp}
        error={actionData?.error ?? null}
      />
    </AppSetupPage>
  );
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

function OnboardingStep({
  state,
  memberOf,
  administrations,
  workspaceSetUp,
  error,
}: {
  state: UserOnboardingState;
  memberOf: readonly string[];
  administrations: readonly PersonalWorkspaceAdministration[];
  workspaceSetUp: boolean;
  error: string | null;
}) {
  switch (state.status) {
    case "asking":
      // A new question, or another round of one, is a new form, not the last one's typed input.
      return (
        <Question
          key={promptKey(state.prompt)}
          prompt={state.prompt}
          memberOf={memberOf}
          administrations={administrations}
          workspaceSetUp={workspaceSetUp}
          error={error}
        />
      );
    case "setting-up":
    case "complete":
      return <SettingUp />;
    case "failed":
      return (
        <Callout tone="failed" title="Setup stopped">
          {state.message} Contact support to finish setting up your account.
        </Callout>
      );
    default:
      throw new Error("Unsupported onboarding state.", { cause: state satisfies never });
  }
}

function QuestionHeading({ title, description }: { title: string; description: string }) {
  return (
    <div className="space-y-space-100">
      <h1 className="text-2xl leading-tight font-semibold text-balance">{title}</h1>
      <p className="text-sm text-pretty text-[var(--bo-muted)]">{description}</p>
    </div>
  );
}

/** Names the question onboarding asks, and which round of it. */
function promptKey(prompt: OnboardingPrompt): string {
  switch (prompt.question) {
    case "client-name":
      return `${prompt.question}:${prompt.client}`;
    case "more-clients":
      return `${prompt.question}:${prompt.clients.length}`;
    case "administration":
    case "usage":
    case "jurisdiction":
    case "organization-name":
    case "agency-name":
      return prompt.question;
    default:
      throw new Error("Unsupported onboarding question.", { cause: prompt satisfies never });
  }
}

/** The page asking one question, the only one on it. */
function Question({
  prompt,
  memberOf,
  administrations,
  workspaceSetUp,
  error,
}: {
  prompt: OnboardingPrompt;
  memberOf: readonly string[];
  administrations: readonly PersonalWorkspaceAdministration[];
  workspaceSetUp: boolean;
  error: string | null;
}) {
  switch (prompt.question) {
    case "administration":
      return (
        <AdministrationQuestion
          administrations={administrations}
          workspaceSetUp={workspaceSetUp}
          error={error}
        />
      );
    case "usage":
      return <UsageQuestion error={error} />;
    case "jurisdiction":
      return <JurisdictionQuestion memberOf={memberOf} error={error} />;
    case "organization-name":
      return (
        <NameQuestion
          question={prompt.question}
          title="What is your organization called?"
          description="Your team shares its projects, automations, and integrations. You can rename it later."
          label="Organization name"
          submitLabel="Create organization"
          error={error}
        />
      );
    case "agency-name":
      return (
        <NameQuestion
          question={prompt.question}
          title="What is your agency called?"
          description="Your agency manages an organization for each of its clients. You can rename it later."
          label="Agency name"
          submitLabel="Create agency"
          error={error}
        />
      );
    case "client-name":
      return (
        <NameQuestion
          question={prompt.question}
          title={prompt.client === 1 ? "Who is your first client?" : "Who is your next client?"}
          description="Each client gets an organization your agency manages. You can add more later."
          label="Client name"
          submitLabel="Create client"
          error={error}
        />
      );
    case "more-clients":
      return <MoreClientsQuestion clients={prompt.clients} error={error} />;
    default:
      throw new Error("Unsupported onboarding question.", { cause: prompt satisfies never });
  }
}

/** A question's form, which names the question it answers, and the buttons that answer it. */
function QuestionForm({
  question,
  title,
  description,
  error,
  actions,
  children,
}: {
  question: OnboardingQuestion;
  title: string;
  description: string;
  error: string | null;
  actions: ReactNode;
  children: ReactNode;
}) {
  const { askAnalytics } = useLoaderData<typeof loader>();
  return (
    <Form method="post" className="flex flex-col">
      <input type="hidden" name="question" value={question} />
      <QuestionHeading title={title} description={description} />
      {/* A question that only offers its actions, such as whether to add another client, has no
          body, so its heading leads straight to them. */}
      {children !== null || error ? (
        <div className="mt-space-300 flex flex-col gap-space-200">
          {children}
          {error ? (
            <Callout tone="failed" title="Check your answer">
              {error}
            </Callout>
          ) : null}
        </div>
      ) : null}
      {askAnalytics ? <AnalyticsConsentCheckbox /> : null}
      <div className="mt-space-400 flex flex-wrap justify-end gap-space-100">{actions}</div>
    </Form>
  );
}

function AnalyticsConsentCheckbox() {
  const origins = useAppOrigins();
  return (
    // Inset like the radio cards above, by their padding and 1px border, so it lines up with them.
    <div className="mt-space-300 border-t border-[var(--bo-border)] px-[calc(var(--spacing-space-150)+1px)] pt-space-300">
      <Checkbox
        name="analyticsConsent"
        value="granted"
        defaultChecked
        description={
          <>
            Session recordings hide all text and everything you type, and leave images out. Saved to
            your account; change it at any time in Settings, under Privacy. Details are in our{" "}
            <a
              href={`${origins.site}/legal/privacy`}
              className="underline underline-offset-2 hover:text-[var(--bo-fg)]"
            >
              Privacy policy
            </a>
            .
          </>
        }
      >
        Help improve Leyway with session recordings
      </Checkbox>
    </div>
  );
}

/**
 * Submits the question's form, saying it saves while this button's answer is on its way. A button
 * with a value is one of several answers; only the one pressed says so.
 */
function SubmitButton({
  label,
  variant,
  value,
}: {
  label: string;
  variant: "accent" | "secondary";
  value: { name: string; value: string } | null;
}) {
  const navigation = useNavigation();
  const submitting = navigation.state !== "idle" && navigation.formMethod === "POST";
  const pressed = value === null || navigation.formData?.get(value.name) === value.value;
  return (
    <Button
      variant={variant}
      type="submit"
      disabled={submitting}
      {...(value === null ? {} : { name: value.name, value: value.value })}
    >
      {submitting && pressed ? "Saving…" : label}
    </Button>
  );
}

/** Asks for the name of one organization, which onboarding creates next. */
function NameQuestion({
  question,
  title,
  description,
  label,
  submitLabel,
  error,
}: {
  question: "organization-name" | "agency-name" | "client-name";
  title: string;
  description: string;
  label: string;
  submitLabel: string;
  error: string | null;
}) {
  return (
    <QuestionForm
      question={question}
      title={title}
      description={description}
      error={error}
      actions={<SubmitButton label={submitLabel} variant="accent" value={null} />}
    >
      <Field label={label} required>
        <Input type="text" name="name" required maxLength={100} className="w-full" />
      </Field>
    </QuestionForm>
  );
}

/** After each client onboarding created, offers another or finishing. */
function MoreClientsQuestion({
  clients,
  error,
}: {
  clients: readonly string[];
  error: string | null;
}) {
  return (
    <QuestionForm
      question="more-clients"
      title="Add another client?"
      description={`Your agency manages ${listNames(clients)}. You can also add clients later.`}
      error={error}
      actions={
        <>
          <SubmitButton
            label="Add another client"
            variant="secondary"
            value={{ name: "more", value: "true" }}
          />
          <SubmitButton
            label="Finish setup"
            variant="accent"
            value={{ name: "more", value: "false" }}
          />
        </>
      }
    >
      {null}
    </QuestionForm>
  );
}

/** "Acme", "Acme and Globex", or "Acme, Globex, and Initech". */
function listNames(names: readonly string[]): string {
  return new Intl.ListFormat("en", { style: "long", type: "conjunction" }).format(names);
}

/**
 * Tells the person who else may see and act in their personal workspace, and who set it up when an
 * organization created their account, then lets them continue or leave an organization instead.
 */
function AdministrationQuestion({
  administrations,
  workspaceSetUp,
  error,
}: {
  administrations: readonly PersonalWorkspaceAdministration[];
  workspaceSetUp: boolean;
  error: string | null;
}) {
  // An organization that created the account set the workspace up; one managed by another was set
  // up by that other, which is who the person deals with.
  const setUpBy = administrations.map(
    ({ name, managingOrganizationName }) => managingOrganizationName ?? name,
  );
  return (
    <QuestionForm
      question="administration"
      title={
        workspaceSetUp
          ? new Set(setUpBy).size === 1
            ? `${setUpBy[0]} set up your workspace`
            : "Your workspace is set up"
          : "Who can see your workspace"
      }
      description={
        workspaceSetUp
          ? "Your Leyway account and personal workspace were created for you, ready to use. Your workspace holds your own automations, files, and connected accounts."
          : "Your personal workspace holds your own automations, files, and connected accounts. The owners and admins of the organizations you belong to can see and act in it."
      }
      error={error}
      actions={<SubmitButton label="Continue" variant="accent" value={null} />}
    >
      <ul className="space-y-space-100">
        {administrations.map(({ organizationId, name, managingOrganizationName, leavable }) => (
          <li
            key={organizationId}
            className="space-y-space-100 rounded-[4px] border border-[color:var(--bo-border)] bg-[var(--bo-panel)] px-space-150 py-space-150"
          >
            <p className="text-sm font-semibold">{name}</p>
            <p className="text-sm text-pretty text-[var(--bo-muted)]">
              {managingOrganizationName === null
                ? `${name}'s owners and admins`
                : `${name}'s owners and admins, and ${managingOrganizationName}'s, which manages it,`}{" "}
              {workspaceSetUp
                ? "can see and act in your workspace, so they can set it up and help you with it."
                : "can see and act in your workspace."}
            </p>
            {leavable ? (
              <LeaveButton organizationId={organizationId} name={name} />
            ) : (
              <p className="text-xs text-[var(--bo-muted)]">
                You are its only owner, so you stay in it.
              </p>
            )}
          </li>
        ))}
      </ul>
    </QuestionForm>
  );
}

/** Leaving is the exception, so it is a quiet link-sized button beside the main Continue. */
function LeaveButton({ organizationId, name }: { organizationId: string; name: string }) {
  const navigation = useNavigation();
  const submitting = navigation.state !== "idle" && navigation.formMethod === "POST";
  return (
    <button
      type="submit"
      name="leave"
      value={organizationId}
      disabled={submitting}
      className="cursor-pointer text-xs text-[var(--bo-muted)] underline-offset-2 transition-colors duration-150 hover:text-[var(--bo-fg)] hover:underline disabled:cursor-not-allowed disabled:opacity-60"
    >
      {submitting && navigation.formData?.get("leave") === organizationId
        ? "Leaving…"
        : `Leave ${name} instead`}
    </button>
  );
}

type Usage = OnboardingAnswerTo<"usage">["usage"];

function UsageQuestion({ error }: { error: string | null }) {
  const [usage, setUsage] = useState<Usage>("personal");
  return (
    <QuestionForm
      question="usage"
      title="How will you use Leyway?"
      description="This decides what Leyway sets up for you. You can create more organizations later."
      error={error}
      actions={<SubmitButton label="Continue" variant="accent" value={null} />}
    >
      <RadioCards
        label="How you use Leyway"
        name="usage"
        value={usage}
        onValueChange={setUsage}
        options={[
          {
            value: "personal",
            label: "Just me",
            description: "Work in your own workspace. Nothing else to set up.",
            mark: { kind: "icon", icon: "user" },
          },
          {
            value: "organization",
            label: "My organization",
            description: "Share projects, automations, and integrations with your team.",
            mark: { kind: "icon", icon: "users" },
          },
          {
            value: "agency",
            label: "An agency",
            description: "Run Leyway for clients, each in an organization your agency manages.",
            mark: { kind: "icon", icon: "briefcase" },
          },
        ]}
      />
    </QuestionForm>
  );
}

type JurisdictionChoice = typeof NO_JURISDICTION | "eu" | "us";

function JurisdictionQuestion({
  memberOf,
  error,
}: {
  memberOf: readonly string[];
  error: string | null;
}) {
  const [jurisdiction, setJurisdiction] = useState<JurisdictionChoice>(NO_JURISDICTION);
  return (
    <QuestionForm
      question="jurisdiction"
      title="Where should your data be kept?"
      description={
        memberOf.length > 0
          ? `You are a member of ${memberOf.join(", ")}. This choice is for your own workspace; it cannot be changed later.`
          : "Your workspace and the organizations you set up keep their data here. It cannot be changed later."
      }
      error={error}
      actions={<SubmitButton label="Continue" variant="accent" value={null} />}
    >
      <RadioCards
        label="Where your data is kept"
        name="jurisdiction"
        value={jurisdiction}
        onValueChange={setJurisdiction}
        options={[
          {
            value: NO_JURISDICTION,
            label: "No preference",
            description: "Data is kept close to wherever it is used.",
            mark: { kind: "icon", icon: "globe" },
          },
          {
            value: "eu",
            label: "European Union",
            description: "Data stays in the EU, such as for the GDPR.",
            mark: { kind: "flag", region: "eu" },
          },
          {
            value: "us",
            label: "United States",
            description: "Data stays in the United States.",
            mark: { kind: "flag", region: "us" },
          },
        ]}
      />
    </QuestionForm>
  );
}

/** The workflow works on the answer asynchronously, so the page checks back until it moves on. */
function SettingUp() {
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

  return (
    // Shown before the first question, between questions, and before the app opens, so it promises
    // only what comes next.
    <div className="flex flex-col gap-space-100">
      <h1 className="text-2xl leading-tight font-semibold text-balance">One moment</h1>
      <PaneSpinner label="Getting your next step ready" />
    </div>
  );
}
