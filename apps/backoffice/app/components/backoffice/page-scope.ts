import {
  backofficeScopePathSegment,
  type BackofficeContextScope,
} from "@leyway/api/v0/shared/scope";
import { createContext, useContext, useMemo } from "react";

/** The scope of the page beside a conversation, which the person has open as they write. */
export type PageScope = { scope: BackofficeContextScope; label: string };

/**
 * The page beside the agent drawer. Messages to the person's assistant name it, so the assistant
 * works there by default; null where the conversation is the page, as on the agent's own page.
 */
export const PageScopeContext = createContext<PageScope | null>(null);

/** What a message's form carries of the page beside it. */
export function usePageScopeFormFields(): Record<string, string> {
  const pageScope = useContext(PageScopeContext);
  return useMemo(
    (): Record<string, string> =>
      pageScope === null
        ? {}
        : {
            pageScope: backofficeScopePathSegment(pageScope.scope),
            pageScopeLabel: pageScope.label,
          },
    [pageScope],
  );
}
