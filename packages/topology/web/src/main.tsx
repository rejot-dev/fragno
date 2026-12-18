import "./app.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { createBrowserRouter, RouterProvider } from "react-router";

import { ExplorerProvider } from "./data.tsx";
import { EndpointPage } from "./endpoint.tsx";
import { EndpointsPage } from "./endpoints.tsx";
import { FindingsPage } from "./findings.tsx";
import { MapPage } from "./map.tsx";
import { OverviewPage } from "./overview.tsx";
import { ErrorPage, Shell } from "./shell.tsx";
import { StoresPage } from "./stores.tsx";
import { SystemPage } from "./system.tsx";

// Follow the system's appearance; the design system's dark theme hangs off a `dark` class.
const dark = window.matchMedia("(prefers-color-scheme: dark)");
const applyAppearance = () => {
  document.documentElement.classList.toggle("dark", dark.matches);
};
applyAppearance();
dark.addEventListener("change", applyAppearance);

const router = createBrowserRouter([
  {
    Component: Shell,
    ErrorBoundary: ErrorPage,
    children: [
      { index: true, Component: OverviewPage },
      { path: "system", Component: SystemPage },
      { path: "endpoints", Component: EndpointsPage },
      { path: "endpoint", Component: EndpointPage },
      { path: "map", Component: MapPage },
      { path: "findings", Component: FindingsPage },
      { path: "stores", Component: StoresPage },
    ],
  },
]);

const root = document.getElementById("root");
if (!root) {
  throw new Error("index.html has no #root.");
}
createRoot(root).render(
  <StrictMode>
    <ExplorerProvider>
      <RouterProvider router={router} />
    </ExplorerProvider>
  </StrictMode>,
);
