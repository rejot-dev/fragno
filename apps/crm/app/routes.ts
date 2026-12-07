import { index, layout, route, type RouteConfig } from "@react-router/dev/routes";

export default [
  route("login", "auth/login.tsx"),
  route("signup", "auth/signup.tsx"),
  layout("shell/layout.tsx", [
    index("contacts/contacts.tsx"),
    route("contacts/:contactId", "contacts/contact.tsx"),
    // Admins connect the CRM to Leyway and link their own Leyway account.
    route("settings/leyway", "settings/leyway.tsx"),
    route("settings/leyway/installed", "settings/installed.ts"),
  ]),
] satisfies RouteConfig;
