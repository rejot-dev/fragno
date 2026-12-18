import { createContext, type ReactNode, useContext } from "react";

/**
 * Where Leyway's site and its app are served, as origins to put before their paths, such as
 * `${origins.app}/backoffice`. Each app names the other's origin, deployed and on its dev server,
 * and leaves its own empty, so its own links stay relative.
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
