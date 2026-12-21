import { Button } from "../controls/button";
import { RadioCards } from "../controls/radio-cards";
import { StandalonePageAccount } from "../layout/standalone-page";
import { AppSetupPage } from "./app-setup-page";

export default { title: "Layout/App setup page", parameters: { frame: "page" } };

export function Onboarding() {
  return (
    <AppSetupPage
      account={
        <StandalonePageAccount
          email="ada@example.com"
          signOut={
            <button
              type="button"
              className="cursor-pointer text-[var(--bo-muted)] underline underline-offset-2 transition-colors duration-150 hover:text-[var(--bo-fg)]"
            >
              Sign out
            </button>
          }
        />
      }
    >
      {/* Laid out as Backoffice's onboarding lays out a question. */}
      <div className="flex flex-col">
        <div className="space-y-space-100">
          <h1 className="text-2xl leading-tight font-semibold text-balance">
            How will you use Leyway?
          </h1>
          <p className="text-sm text-pretty text-[var(--bo-muted)]">
            This decides what Leyway sets up for you. You can create more organizations later.
          </p>
        </div>
        <div className="mt-space-300">
          <RadioCards
            label="How you use Leyway"
            name="usage"
            value="personal"
            onValueChange={() => undefined}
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
        </div>
        <Button variant="accent" type="button" className="mt-space-400 self-end">
          Continue
        </Button>
      </div>
    </AppSetupPage>
  );
}
