import { useState, type ReactNode } from "react";

import { Button } from "../controls/button";
import { Checkbox } from "../controls/checkbox";
import { Field } from "../controls/field";
import { Input } from "../controls/input";
import { RadioCards } from "../controls/radio-cards";
import { Callout } from "../feedback/callout";
import { PaneSpinner } from "../feedback/pane-message";
import { useAppOrigins } from "../layout/app-origins";

/** The jurisdiction form value for no preference, as a form cannot submit null. */
export const NO_JURISDICTION = "anywhere";

/** An organization whose owners and admins may act in the person's personal workspace. */
type WorkspaceAdministration = {
  organizationId: string;
  name: string;
  /** The organization managing it, whose owners and admins act in it too; null when none does. */
  managingOrganizationName: string | null;
  leavable: boolean;
};

/** What onboarding shows now: one question, or that it is setting up, or that it stopped. */
export type OnboardingStepView =
  | {
      kind: "administration";
      administrations: readonly WorkspaceAdministration[];
      /** Whether an organization created the account and set up its workspace. */
      workspaceSetUp: boolean;
    }
  | { kind: "usage" }
  | { kind: "jurisdiction"; memberOf: readonly string[] }
  | { kind: "organization-name" }
  | { kind: "agency-name" }
  | { kind: "client-name"; client: number }
  | { kind: "more-clients"; clients: readonly string[] }
  | { kind: "setting-up" }
  | { kind: "failed"; message: string };

type OnboardingQuestionKind = Exclude<OnboardingStepView["kind"], "setting-up" | "failed">;

/**
 * One step of onboarding, the only thing on its page. Each question is a form that names itself in
 * a `question` field; `form` wraps its fields in the element that submits them, and `submission`
 * is what that form is sending, while it does.
 */
export function OnboardingStep({
  step,
  error,
  askAnalytics,
  form,
  submission,
}: {
  step: OnboardingStepView;
  error: string | null;
  /** Whether the question also asks for consent to session recordings, asked once. */
  askAnalytics: boolean;
  form: (fields: ReactNode) => ReactNode;
  submission: FormData | null;
}) {
  if (step.kind === "setting-up") {
    return <SettingUp />;
  }
  if (step.kind === "failed") {
    return (
      <Callout tone="failed" title="Setup stopped">
        {step.message} Contact support to finish setting up your account.
      </Callout>
    );
  }
  // A new question, or another round of one, is a new form, not the last one's typed input.
  return (
    <Question
      key={stepKey(step)}
      step={step}
      environment={{ error, askAnalytics, form, submission }}
    />
  );
}

type QuestionEnvironment = {
  error: string | null;
  askAnalytics: boolean;
  form: (fields: ReactNode) => ReactNode;
  submission: FormData | null;
};

/** Names the question onboarding asks, and which round of it. */
function stepKey(step: Exclude<OnboardingStepView, { kind: "setting-up" | "failed" }>): string {
  switch (step.kind) {
    case "client-name":
      return `${step.kind}:${step.client}`;
    case "more-clients":
      return `${step.kind}:${step.clients.length}`;
    case "administration":
    case "usage":
    case "jurisdiction":
    case "organization-name":
    case "agency-name":
      return step.kind;
    default:
      throw new Error("Unsupported onboarding question.", { cause: step satisfies never });
  }
}

/** The page asking one question. */
function Question({
  step,
  environment,
}: {
  step: Exclude<OnboardingStepView, { kind: "setting-up" | "failed" }>;
  environment: QuestionEnvironment;
}) {
  switch (step.kind) {
    case "administration":
      return (
        <AdministrationQuestion
          administrations={step.administrations}
          workspaceSetUp={step.workspaceSetUp}
          environment={environment}
        />
      );
    case "usage":
      return <UsageQuestion environment={environment} />;
    case "jurisdiction":
      return <JurisdictionQuestion memberOf={step.memberOf} environment={environment} />;
    case "organization-name":
      return (
        <NameQuestion
          question={step.kind}
          title="What is your organization called?"
          description="Your team shares its projects, automations, and integrations. You can rename it later."
          label="Organization name"
          submitLabel="Create organization"
          environment={environment}
        />
      );
    case "agency-name":
      return (
        <NameQuestion
          question={step.kind}
          title="What is your agency called?"
          description="Your agency manages an organization for each of its clients. You can rename it later."
          label="Agency name"
          submitLabel="Create agency"
          environment={environment}
        />
      );
    case "client-name":
      return (
        <NameQuestion
          question={step.kind}
          title={step.client === 1 ? "Who is your first client?" : "Who is your next client?"}
          description="Each client gets an organization your agency manages. You can add more later."
          label="Client name"
          submitLabel="Create client"
          environment={environment}
        />
      );
    case "more-clients":
      return <MoreClientsQuestion clients={step.clients} environment={environment} />;
    default:
      throw new Error("Unsupported onboarding question.", { cause: step satisfies never });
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

/** A question's form, which names the question it answers, and the buttons that answer it. */
function QuestionForm({
  question,
  title,
  description,
  environment,
  actions,
  children,
}: {
  question: OnboardingQuestionKind;
  title: string;
  description: string;
  environment: QuestionEnvironment;
  actions: ReactNode;
  children: ReactNode;
}) {
  const { error, askAnalytics, form } = environment;
  return form(
    <div className="flex flex-col">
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
    </div>,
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
  submission,
}: {
  label: string;
  variant: "accent" | "secondary";
  value: { name: string; value: string } | null;
  submission: FormData | null;
}) {
  const pressed = value === null || submission?.get(value.name) === value.value;
  return (
    <Button
      variant={variant}
      type="submit"
      disabled={submission !== null}
      {...(value === null ? {} : { name: value.name, value: value.value })}
    >
      {submission !== null && pressed ? "Saving…" : label}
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
  environment,
}: {
  question: "organization-name" | "agency-name" | "client-name";
  title: string;
  description: string;
  label: string;
  submitLabel: string;
  environment: QuestionEnvironment;
}) {
  return (
    <QuestionForm
      question={question}
      title={title}
      description={description}
      environment={environment}
      actions={
        <SubmitButton
          label={submitLabel}
          variant="accent"
          value={null}
          submission={environment.submission}
        />
      }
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
  environment,
}: {
  clients: readonly string[];
  environment: QuestionEnvironment;
}) {
  return (
    <QuestionForm
      question="more-clients"
      title="Add another client?"
      description={`Your agency manages ${listNames(clients)}. You can also add clients later.`}
      environment={environment}
      actions={
        <>
          <SubmitButton
            label="Add another client"
            variant="secondary"
            value={{ name: "more", value: "true" }}
            submission={environment.submission}
          />
          <SubmitButton
            label="Finish setup"
            variant="accent"
            value={{ name: "more", value: "false" }}
            submission={environment.submission}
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
  environment,
}: {
  administrations: readonly WorkspaceAdministration[];
  workspaceSetUp: boolean;
  environment: QuestionEnvironment;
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
      environment={environment}
      actions={
        <SubmitButton
          label="Continue"
          variant="accent"
          value={null}
          submission={environment.submission}
        />
      }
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
              <LeaveButton
                organizationId={organizationId}
                name={name}
                submission={environment.submission}
              />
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
function LeaveButton({
  organizationId,
  name,
  submission,
}: {
  organizationId: string;
  name: string;
  submission: FormData | null;
}) {
  return (
    <button
      type="submit"
      name="leave"
      value={organizationId}
      disabled={submission !== null}
      className="cursor-pointer text-xs text-[var(--bo-muted)] underline-offset-2 transition-colors duration-150 hover:text-[var(--bo-fg)] hover:underline disabled:cursor-not-allowed disabled:opacity-60"
    >
      {submission?.get("leave") === organizationId ? "Leaving…" : `Leave ${name} instead`}
    </button>
  );
}

type Usage = "personal" | "organization" | "agency";

function UsageQuestion({ environment }: { environment: QuestionEnvironment }) {
  const [usage, setUsage] = useState<Usage>("personal");
  return (
    <QuestionForm
      question="usage"
      title="How will you use Leyway?"
      description="This decides what Leyway sets up for you. You can create more organizations later."
      environment={environment}
      actions={
        <SubmitButton
          label="Continue"
          variant="accent"
          value={null}
          submission={environment.submission}
        />
      }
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
  environment,
}: {
  memberOf: readonly string[];
  environment: QuestionEnvironment;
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
      environment={environment}
      actions={
        <SubmitButton
          label="Continue"
          variant="accent"
          value={null}
          submission={environment.submission}
        />
      }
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

function SettingUp() {
  return (
    // Shown before the first question, between questions, and before the app opens, so it promises
    // only what comes next.
    <div className="flex flex-col gap-space-100">
      <h1 className="text-2xl leading-tight font-semibold text-balance">One moment</h1>
      <PaneSpinner label="Getting your next step ready" />
    </div>
  );
}
