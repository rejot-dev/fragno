import { createContext, type ReactNode, useContext } from "react";

/**
 * Where Leyway's site and its app are served, as origins to put before their paths, such as
 * `${origins.app}/backoffice`. Deployed, both share one domain, so both are empty and links stay
 * relative. Their dev servers listen on different ports, so each app names the other's there.
 */
export type AppOrigins = { site: string; app: string };

const AppOriginsContext = createContext<AppOrigins>({ site: "", app: "" });

export function AppOriginsProvider({
  origins,
  children,
}: {
  origins: AppOrigins;
  children: ReactNode;
}) {
  return <AppOriginsContext value={origins}>{children}</AppOriginsContext>;
}

export function useAppOrigins(): AppOrigins {
  return useContext(AppOriginsContext);
}
