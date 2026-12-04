import { Link, Outlet, useLoaderData, useOutletContext, useParams } from "react-router";

import type { Route } from "./+types/repositories";
import { gitHubConnection } from "./connection.server";
import type { GitHubRepositorySummary } from "./data";
import type { GitHubLayoutContext } from "./shared";

type GitHubRepositoriesLoaderData = {
  configError: string | null;
  reposError: string | null;
  repos: GitHubRepositorySummary[];
};

export type GitHubRepositoriesOutletContext = {
  repos: GitHubRepositorySummary[];
  selectedRepoId: string | null;
  basePath: string;
};

export const middleware: Route.MiddlewareFunction[] = [gitHubConnection.requireConfigured];

export async function loader({ request, context }: Route.LoaderArgs) {
  const { configError, linkedRepositories } = await gitHubConnection
    .require({ request, context })
    .configuration();
  // The middleware sent a loaded configuration without linked repositories to configuration.
  if (linkedRepositories === null) {
    return { configError, reposError: null, repos: [] } satisfies GitHubRepositoriesLoaderData;
  }

  return {
    configError: null,
    reposError: linkedRepositories.reposError,
    repos: linkedRepositories.repos,
  } satisfies GitHubRepositoriesLoaderData;
}

export default function BackofficeOrganizationGitHubRepositories() {
  const { repos, configError, reposError } = useLoaderData<typeof loader>();
  const { basePath: integrationBasePath } = useOutletContext<GitHubLayoutContext>();
  const { repoId } = useParams();
  const selectedRepoId = repoId ?? null;
  const basePath = `${integrationBasePath}/repositories`;
  const isDetailRoute = Boolean(selectedRepoId);

  if (configError) {
    return (
      <div className="border border-red-200 bg-red-50 p-space-150 text-sm text-red-600">
        {configError}
      </div>
    );
  }

  if (reposError) {
    return (
      <div className="border border-red-200 bg-red-50 p-space-150 text-sm text-red-600">
        {reposError}
      </div>
    );
  }

  if (!repos.length) {
    return (
      <div className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150 text-sm text-[var(--bo-muted)]">
        No linked repositories yet. Use the Configuration tab to link repositories first.
      </div>
    );
  }

  const listVisibility = isDetailRoute ? "hidden lg:block" : "block";
  const detailVisibility = isDetailRoute ? "block" : "hidden lg:block";

  return (
    <section className="grid gap-space-150 lg:grid-cols-[1fr_1.45fr]">
      <div
        className={`${listVisibility} border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150`}
      >
        <div className="flex items-center justify-between">
          <div>
            <p className="text-[10px] tracking-[0.24em] text-[var(--bo-muted-2)] uppercase">
              Repositories
            </p>
            <h2 className="mt-space-100 text-xl font-semibold text-[var(--bo-fg)]">
              Linked repositories
            </h2>
          </div>
          <span className="border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-050 text-[10px] tracking-[0.22em] text-[var(--bo-muted)] uppercase">
            {repos.length} total
          </span>
        </div>

        <div className="mt-space-150 space-y-space-100">
          {repos.map((repo) => {
            const isSelected = repo.id === selectedRepoId;
            return (
              <Link
                key={repo.id}
                to={`${basePath}/${repo.id}`}
                aria-current={isSelected ? "page" : undefined}
                className={
                  isSelected
                    ? "block w-full border border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] px-space-100 py-space-100 text-left text-[var(--bo-fg)] shadow-[var(--bo-selected-shadow)]"
                    : "block w-full border border-[color:var(--bo-border)] bg-[var(--bo-panel-2)] px-space-100 py-space-100 text-left text-[var(--bo-muted)] hover:border-[color:var(--bo-border-strong)]"
                }
              >
                <div className="flex items-center justify-between gap-space-100">
                  <div>
                    <p className="text-sm font-semibold text-[var(--bo-fg)]">{repo.fullName}</p>
                    <p className="text-xs text-[var(--bo-muted-2)]">
                      Installation {repo.installationId} ·{" "}
                      {repo.defaultBranch ? `default ${repo.defaultBranch}` : "no default branch"}
                    </p>
                  </div>
                  <span className="border border-[color:var(--bo-border)] bg-[var(--bo-panel)] px-space-100 py-space-050 text-[9px] tracking-[0.22em] uppercase">
                    {repo.isPrivate ? "Private" : "Public"}
                  </span>
                </div>
              </Link>
            );
          })}
        </div>
      </div>

      <div
        className={`${detailVisibility} border border-[color:var(--bo-border)] bg-[var(--bo-panel)] p-space-150`}
      >
        <Outlet
          context={{
            repos,
            selectedRepoId,
            basePath,
          }}
        />
      </div>
    </section>
  );
}
