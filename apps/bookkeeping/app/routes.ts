import { index, layout, route, type RouteConfig } from "@react-router/dev/routes";

export default [
  layout("public/layout.tsx", [
    index("public/home.tsx"),
    route("signup", "public/signup.tsx"),
    route("login", "public/login.tsx"),
    route("help", "public/help.tsx"),
    route("name", "public/name.tsx"),
    route("account", "public/account.tsx"),
    route("start", "organizations/start.tsx"),
    route("invitations/:invitationId", "invitations/invitation.tsx"),
  ]),
  // Operators run Bookkeeping and create firms; they are the operator organization's members.
  route("operator", "operator/layout.tsx", [
    index("operator/firms.tsx"),
    route("firms/new", "operator/new-firm.tsx"),
    route("members", "operator/members.tsx"),
  ]),
  // An accounting firm: its clients and its team.
  route("f/:slug", "firms/layout.tsx", [
    index("firms/dashboard.tsx"),
    route("clients/new", "firms/new-client.tsx"),
    route("members", "firms/members.tsx"),
    route("usage", "firms/usage.tsx"),
    route("usage/:client", "firms/client-usage.tsx"),
    route("usage/:client/:administration", "firms/administration-usage.tsx"),
  ]),
  // A client's workspace: the administrations a firm keeps for it, and its team.
  route("w/:slug", "clients/layout.tsx", [
    index("clients/overview.tsx"),
    route("administrations/new", "administrations/new.tsx"),
    // One administration's books.
    route("a/:administration", "books/layout.tsx", [
      index("books/journal.tsx"),
      route("entries/new", "books/new-entry.tsx"),
      route("entries/:journal/:entryNumber", "books/entry.tsx"),
      route("documents", "documents/documents.tsx"),
      route("documents/:documentId", "documents/document.tsx"),
      route("documents/:documentId/file", "documents/document-file.ts"),
      route("bank", "banking/accounts.tsx"),
      route("bank/:bankAccountId", "banking/account.tsx"),
      route("bank/transactions/:transactionId", "banking/transaction.tsx"),
      route("accounts", "books/accounts.tsx"),
      route("accounts/:accountId", "books/account.tsx"),
      route("trial-balance", "books/trial-balance.tsx"),
      route("parties", "books/parties.tsx"),
      route("parties/:partyAccountId", "books/party-account.tsx"),
      route("settings", "books/settings.tsx"),
      // The agent everyone in the workspace asks about these books.
      route("ask", "ask/ask.tsx"),
      route("ask/agent", "ask/agent.ts"),
      route("ask/history", "ask/history.ts"),
      route("ask/documents", "ask/documents.ts"),
      route("ask/dictation", "ask/dictation.ts"),
    ]),
    route("members", "clients/members.tsx"),
    route("usage", "clients/usage.tsx"),
    route("usage/:administration", "clients/administration-usage.tsx"),
  ]),
] satisfies RouteConfig;
