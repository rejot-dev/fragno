import { MarkdownTextProvider } from "@fragno-private/backoffice-ui/markdown-text";
import { createContext, useContext, useEffect, type ReactNode } from "react";

import { backofficeResolvedScopeId } from "@/backoffice-runtime/resolved-scope";
import { showScopeReplicas } from "@/fragno/lofi/browser-replica";
import {
  MarkdownText,
  SitesDomainProvider,
} from "@/routes/backoffice/agents/session-detail/message-content";

import type { CurrentBackofficeContext } from "./current-context-state";
import { FileScopeProvider, LinkableScopesProvider } from "./file-scope";

const CurrentBackofficeReactContext = createContext<CurrentBackofficeContext | null>(null);

export function CurrentBackofficeProvider({
  value,
  children,
}: {
  value: CurrentBackofficeContext;
  children: ReactNode;
}) {
  const scope = backofficeResolvedScopeId(value.resolvedScope);
  useEffect(() => showScopeReplicas(scope), [scope]);

  return (
    <CurrentBackofficeReactContext.Provider value={value}>
      <LinkableScopesProvider resolveScope={value.resolveScope}>
        <FileScopeProvider scope={value.resolvedScope}>
          <SitesDomainProvider domain={value.sitesDomain}>
            <MarkdownTextProvider component={MarkdownText}>{children}</MarkdownTextProvider>
          </SitesDomainProvider>
        </FileScopeProvider>
      </LinkableScopesProvider>
    </CurrentBackofficeReactContext.Provider>
  );
}

export function useCurrentBackofficeContext(): CurrentBackofficeContext {
  const context = useContext(CurrentBackofficeReactContext);
  if (!context) {
    throw new Error("Current Backoffice context is unavailable outside BackofficeLayout.");
  }
  return context;
}
