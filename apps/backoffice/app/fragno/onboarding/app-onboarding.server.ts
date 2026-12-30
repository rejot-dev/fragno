import type { RouterContextProvider } from "react-router";

import type { BackofficeMeData } from "@/fragno/auth/contracts";
import { BackofficeWorkerContext } from "@/worker-runtime/router-context";

import type { AppOnboarding, UserOnboardingState } from "./contracts";

/**
 * Whether onboarding, where it stands, opens the app: once it only waits on the assistant's
 * questions, which the app asks, or once it is complete.
 */
export function appOnboardingOf(state: UserOnboardingState): AppOnboarding {
  switch (state.status) {
    case "asking": {
      const { prompt } = state;
      if (prompt.question === "first-workflow") {
        return { status: "open", guide: prompt };
      }
      return prompt.question === "connect-integration"
        ? { status: "open", guide: { question: "connect-integration" } }
        : { status: "onboarding" };
    }
    case "complete":
      return { status: "open", guide: null };
    case "setting-up":
    case "failed":
      return { status: "onboarding" };
    default:
      throw new Error("Unsupported onboarding state.", { cause: state satisfies never });
  }
}

/**
 * Where onboarding leaves the person for the app. Only someone it has not finished is read from
 * System's Automations, which onboard everyone, so pages after onboarding do not wait on it.
 */
export async function readAppOnboarding(
  context: Readonly<RouterContextProvider>,
  me: BackofficeMeData,
): Promise<AppOnboarding> {
  if (me.user.onboardedAt !== null) {
    return { status: "open", guide: null };
  }
  // The app opens the personal scope, which onboarding's jurisdiction question creates.
  if (me.user.personalScope === null) {
    return { status: "onboarding" };
  }
  const state = await context
    .get(BackofficeWorkerContext)
    .runtime.objects.automations.singleton()
    .commands.startUserOnboarding({ userId: me.user.id });
  return appOnboardingOf(state);
}
