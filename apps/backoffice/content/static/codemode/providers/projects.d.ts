// Projects in an organization. Read to create or list projects.
type ProjectsCodemodeProvider = {
  /**
   * Create a project in an organization as the current user. Call it on the organization: in its own scope, or from any other, such as a personal scope, as `context.org(orgId).projects.create(...)`; a project, personal scope, app workspace, or System owns no projects. Reach the new project as `context.org(orgId).project(projectId)`. Omit slug to derive it from the name; slugs must be unique within the owner.
   * Requires `projects.create`.
   * @remarks Writes without overwriting or deleting.
   */
  create(input: ProjectsCreateInput): Promise<ProjectsCreateOutput>;
  /**
   * List an organization's projects, ordered by slug, including archived projects. Call it on the organization: in its own scope, or from any other, such as a personal scope, as `context.org(orgId).projects.list(...)`; a project, personal scope, app workspace, or System has no projects to list. Resume with nextCursor and the same pageSize.
   * Requires `projects.read`.
   * @remarks Read-only.
   */
  list(input: ProjectsListInput): Promise<ProjectsListOutput>;
};
declare const projects: ProjectsCodemodeProvider;

type ProjectCreateInput = {
  name: string;
  slug?: string | null;
  description?: string | null;
};
type ProjectCreateResult = {
  projectId: string;
  slug: string;
};
type DirectoryPageInput = {
  pageSize?: number;
  cursor?: string | null;
};
type ProjectPage = {
  projects: ProjectRecord[];
  nextCursor: string | null;
  hasNextPage: boolean;
};
type ProjectRecord = {
  projectId: string;
  slug: string;
  name: string;
  description: string | null;
  archivedAt: string | null;
  createdByUserId: string;
  /** ISO 8601 datetime string. */
  createdAt: string;
  /** ISO 8601 datetime string. */
  updatedAt: string;
};
type ProjectsCreateInput = ProjectCreateInput;
type ProjectsCreateOutput = ProjectCreateResult;
type ProjectsListInput = DirectoryPageInput;
type ProjectsListOutput = ProjectPage;
