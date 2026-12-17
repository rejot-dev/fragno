// @vitest-environment happy-dom

import { afterEach, assert, describe, expect, test, vi } from "vitest";

import { backofficeScopeProjectOwner } from "@leyway/api/v0/shared/scope";
import { useState } from "react";
import {
  createMemoryRouter,
  RouterProvider,
  useLoaderData,
  type LoaderFunctionArgs,
} from "react-router";

import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";

import { backofficeRouteScopeFromResolvedScope } from "@/backoffice-runtime/resolved-scope";
import {
  backofficeRouteScopePath,
  type BackofficeRouteScope,
} from "@/backoffice-runtime/route-scope";
import type { BackofficeMeData, Organization } from "@/fragno/auth/contracts";
import { resolveBackofficePageScope } from "@/layouts/backoffice-layout-scope";

import { BackofficePhoneTabBar } from "./phone-chrome";
import { BackofficeProjectMenu } from "./project-menu";
import { BackofficeSidebarNav, useBackofficeSections } from "./sidebar-nav";
import { BackofficeTopBar } from "./top-bar";

const organization: Organization = {
  id: "agency-id",
  slug: "agency",
  name: "Agency",
  createdBy: "ada",
  createdAt: new Date("2026-10-01T00:00:00Z"),
  updatedAt: new Date("2026-10-01T00:00:00Z"),
  jurisdiction: null,
};
const me: BackofficeMeData = {
  user: {
    id: "ada",
    name: "Ada",
    email: "ada@example.com",
    emailVerified: true,
    role: "user",
    banned: false,
    createdAt: new Date("2026-10-01T00:00:00Z"),
    updatedAt: new Date("2026-10-01T00:00:00Z"),
    onboardedAt: new Date("2026-01-01T00:00:00.000Z"),
    personalScope: { kind: "user", userId: "ada", jurisdiction: null },
  },
  organizations: [{ organization, roles: ["owner"], through: { kind: "membership" } }],
  activeOrganizationId: null,
  activeOrganization: null,
};
const projects = [
  { id: "books-id", slug: "books", name: "Books" },
  { id: "sales-id", slug: "sales", name: "Sales" },
];
const routers: ReturnType<typeof createMemoryRouter>[] = [];

afterEach(async () => {
  vi.unstubAllGlobals();
  await act(async () => {
    cleanup();
    for (const router of routers.splice(0)) {
      router.dispose();
    }
  });
});

async function loadScope({ params }: LoaderFunctionArgs) {
  const result = await resolveBackofficePageScope<Organization, (typeof projects)[number]>({
    params,
    organizations: [organization],
    findUser: async (userId) => ({ userId, jurisdiction: null }),
    isAppInstalled: async (_owner, appId) => appId === "bookkeeping",
    findProject: async (_owner, slug) => projects.find((project) => project.slug === slug) ?? null,
  });
  assert(result.status === "resolved");
  return result.scope;
}

type Navigation = "desktop" | "phone" | "top-bar";

function NavigationScenario({ navigation }: { navigation: Navigation }) {
  const scope = useLoaderData<typeof loadScope>();
  const [collapsed, setCollapsed] = useState(false);
  const sections = useBackofficeSections(scope, me);
  const routeScope = backofficeRouteScopeFromResolvedScope(scope);
  const owner = backofficeScopeProjectOwner(routeScope);
  return (
    <>
      {navigation === "desktop" ? (
        <BackofficeSidebarNav
          sections={sections}
          feedbackScope={null}
          collapsed={collapsed}
          onCollapsedChange={setCollapsed}
        />
      ) : navigation === "phone" ? (
        <BackofficePhoneTabBar
          sections={sections}
          agentBeside={false}
          agentDrawerOpen={false}
          onAgentDrawerToggle={() => undefined}
          onAgentDrawerReach={() => undefined}
          me={me}
          isLoading={false}
        />
      ) : (
        <BackofficeTopBar
          me={me}
          resolvedScope={scope}
          administeredMember={null}
          projectList={null}
          scopeProbe={null}
          sidebarCollapsed={collapsed}
          coveredByAgent={false}
          agentDrawer={null}
        />
      )}
      {owner ? (
        <BackofficeProjectMenu
          owner={owner}
          currentProject={
            scope.kind === "project"
              ? { slug: scope.project.slug, label: scope.project.name }
              : null
          }
          projects={projects.map((project) => ({ slug: project.slug, label: project.name }))}
          projectsError={null}
          projectsLoading={false}
        />
      ) : null}
    </>
  );
}

async function renderNavigation(initialPath: string, navigation: Navigation) {
  const router = createMemoryRouter(
    [
      ...["/backoffice/organizations/:orgSlug/*", "/backoffice/:section/:scopeKind/:scopeId/*"].map(
        (path) => ({
          path,
          loader: loadScope,
          element: <NavigationScenario navigation={navigation} />,
          hydrateFallbackElement: <p>Loading scope</p>,
        }),
      ),
      { path: "/backoffice/settings", element: <h1>Personal settings</h1> },
    ],
    { initialEntries: [initialPath] },
  );
  routers.push(router);
  // A visible trigger can precede the async route's interaction setup.
  await act(async () => {
    render(<RouterProvider router={router} />);
  });
  return router;
}

// Phones list Settings in the menu that More opens, rather than in the tab bar.
async function querySettingsLink(navigation: Navigation): Promise<HTMLElement | null> {
  if (navigation === "phone") {
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    await screen.findByRole("dialog", { name: "Menu" });
  }
  return screen.queryByRole("link", { name: "Settings" });
}

function personalScopes(userId: string): BackofficeRouteScope[] {
  const owner = { kind: "user" as const, userId, jurisdiction: null };
  const app = { kind: "app" as const, owner, appId: "bookkeeping" };
  return [owner, app, { kind: "project", owner: app, projectSlug: "books" }];
}

describe("scope navigation scenarios", () => {
  test.each(["desktop", "phone"] as const)(
    "%s navigation reaches personal settings from owned descendants but not another member's",
    async (navigation) => {
      const router = await renderNavigation("/backoffice/dashboard/user/ada", navigation);
      await screen.findByRole("navigation", { name: "Leyway" });

      for (const scope of personalScopes("ada")) {
        await act(() =>
          router.navigate(`/backoffice/dashboard/${backofficeRouteScopePath(scope)}`),
        );
        const settings = await querySettingsLink(navigation);
        assert(settings?.getAttribute("href") === "/backoffice/settings");
        fireEvent.click(settings);
        await screen.findByRole("heading", { name: "Personal settings" });
        assert(router.state.location.pathname === "/backoffice/settings");
      }

      for (const scope of personalScopes("cleo")) {
        await act(() =>
          router.navigate(`/backoffice/dashboard/${backofficeRouteScopePath(scope)}`),
        );
        expect(screen.getByRole("navigation", { name: "Leyway" })).toBeTruthy();
        expect(await querySettingsLink(navigation)).toBeNull();
      }
    },
  );

  test.each(["", "/members", "/clients", "/invites", "/billing"])(
    "selecting projects from organization settings%s enters each selected project",
    async (tab) => {
      const settingsPath = `/backoffice/organizations/agency${tab}`;
      const router = await renderNavigation(settingsPath, "desktop");
      await screen.findByRole("button", { name: "Switch project. Current project: none" });

      for (const project of projects) {
        const trigger = screen.getByRole("button", { name: /Switch project/ });
        await act(async () => {
          trigger.focus();
          fireEvent.keyDown(trigger, { key: "ArrowDown" });
          fireEvent.keyUp(trigger, { key: "ArrowDown" });
        });
        const option = await screen.findByRole("menuitem", { name: new RegExp(project.name) });
        await act(async () => {
          fireEvent.click(option);
        });
        await waitFor(() => {
          expect(router.state.location.pathname).toBe(
            `/backoffice/dashboard/project/org:agency:${project.slug}`,
          );
          expect(
            screen.getByRole("button", {
              name: `Switch project. Current project: ${project.name}`,
            }),
          ).toBeTruthy();
        });
        // Settings returns to the tab it was left on.
        assert(
          screen.getByRole("link", { name: "Settings" }).getAttribute("href") === settingsPath,
        );
        await act(() => router.navigate(settingsPath));
        await screen.findByRole("button", { name: "Switch project. Current project: none" });
      }
    },
  );

  test.each(["desktop", "phone"] as const)(
    "%s navigation returns to where each section was left, per scope",
    async (navigation) => {
      const router = await renderNavigation("/backoffice/dashboard/user/ada", navigation);
      const tab = (name: string) =>
        within(screen.getByRole("navigation", { name: "Leyway" })).getByRole("link", { name });
      const follow = async (name: string) => {
        await act(async () => {
          fireEvent.click(tab(name));
        });
      };
      const pathname = () => router.state.location.pathname;

      await act(() => router.navigate("/backoffice/dashboard/user/ada/activity"));
      await follow("Files");
      assert(pathname() === "/backoffice/files/user/ada");
      await act(() => router.navigate("/backoffice/files/user/ada?path=uploads"));

      await follow("Dashboard");
      assert(pathname() === "/backoffice/dashboard/user/ada/activity");
      assert(tab("Files").getAttribute("href") === "/backoffice/files/user/ada?path=uploads");

      // The current section's link starts it over.
      await follow("Dashboard");
      assert(pathname() === "/backoffice/dashboard/user/ada");

      await act(() => router.navigate("/backoffice/files/org/agency"));
      assert(tab("Dashboard").getAttribute("href") === "/backoffice/dashboard/org/agency");
    },
  );

  test("Marketplace returns to the catalog it was left in, not a package opened from it", async () => {
    const router = await renderNavigation(
      "/backoffice/marketplace/org/agency/organization/@agency/weekly-digest/manage",
      "desktop",
    );
    const marketplace = () =>
      within(screen.getByRole("navigation", { name: "Leyway" })).getByRole("link", {
        name: "Marketplace",
      });

    await act(() => router.navigate("/backoffice/files/org/agency"));
    await screen.findByRole("navigation", { name: "Leyway" });
    assert(
      marketplace().getAttribute("href") === "/backoffice/marketplace/org/agency/organization",
    );
  });

  test("the top bar switches to the personal workspace, which leads the scope menu", async () => {
    const warm = vi.fn(async () => new Response(null, { status: 204 }));
    vi.stubGlobal("fetch", warm);
    const router = await renderNavigation("/backoffice/files/org/agency", "top-bar");
    const personalLink = () =>
      screen.queryByRole("link", { name: "Switch to your personal workspace" });

    const personalProject = backofficeRouteScopePath(personalScopes("ada")[2]!);
    for (const scopePath of ["org/agency", personalProject]) {
      await act(() => router.navigate(`/backoffice/files/${scopePath}`));
      await screen.findByRole("link", { name: "Connect" });
      const link = personalLink();
      assert(link);
      await act(async () => {
        fireEvent.click(link);
      });
      await waitFor(() => {
        assert.equal(router.state.location.pathname, "/backoffice/files/user/ada");
      });
      // The scope menu shows the personal workspace once it is selected.
      await screen.findByRole("button", { name: /Current context: ada@example\.com/ });
      assert(personalLink() === null);
    }

    await act(() => router.navigate("/backoffice/files/org/agency"));
    const trigger = await screen.findByRole("button", { name: /Switch scope/ });
    await act(async () => {
      trigger.focus();
      fireEvent.keyDown(trigger, { key: "ArrowDown" });
      fireEvent.keyUp(trigger, { key: "ArrowDown" });
    });
    await screen.findByRole("menuitem", { name: /ada@example\.com/ });
    // Opening the menu warms the personal workspace it offers, not the organization already open.
    expect(warm.mock.calls).toEqual([["/backoffice/warm/user/ada", { method: "POST" }]]);
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual([
      expect.stringContaining("ada@example.com"),
      expect.stringMatching(/Agency$/),
      expect.stringContaining("Agency members"),
      "Sign out",
    ]);
  });

  test("the top bar's Connect opens the wizard of whichever scope is selected", async () => {
    const router = await renderNavigation("/backoffice/dashboard/user/ada", "top-bar");
    await screen.findByRole("link", { name: "Connect" });

    const scopePaths = [
      ...personalScopes("ada").map(backofficeRouteScopePath),
      "org/agency",
      "project/org:agency:sales",
    ];
    for (const scopePath of scopePaths) {
      await act(() => router.navigate(`/backoffice/dashboard/${scopePath}`));
      fireEvent.click(await screen.findByRole("link", { name: "Connect" }));
      await waitFor(() => {
        expect(router.state.location.pathname).toBe(
          `/backoffice/integrations/${scopePath}/connect`,
        );
      });
      const connect = await screen.findByRole("link", { name: "Connect" });
      assert(connect.getAttribute("aria-current") === "page");
    }
  });
});
