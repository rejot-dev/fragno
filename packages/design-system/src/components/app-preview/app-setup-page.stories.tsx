import { StandalonePageAccount } from "../layout/standalone-page";
import { OnboardingStep } from "../onboarding/onboarding-step";
import { AppSetupPage } from "./app-setup-page";

export default { title: "Layout/App setup page", parameters: { frame: "page" } };

// One step on the page; Flows/Onboarding clicks through them all.
export function Onboarding() {
  return (
    <AppSetupPage
      personName="Ada Lovelace"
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
      <OnboardingStep
        step={{ kind: "usage" }}
        error={null}
        askAnalytics
        form={(fields) => <form>{fields}</form>}
        submission={null}
      />
    </AppSetupPage>
  );
}
