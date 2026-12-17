import type { Config } from "@react-router/dev/config";

export default {
  ssr: true,
  splitRouteModules: true,
  // Leyway's site shares the domain and answers /__manifest itself; Backoffice keeps its route
  // manifest under its own paths, which the domain sends to Backoffice.
  routeDiscovery: { mode: "lazy", manifestPath: "/backoffice/__manifest" },
  buildDirectory: process.env.BACKOFFICE_TARGET === "node" ? "build-node" : "build",
} satisfies Config;
