// Projects in an organization. Read to create or list projects.
type ProjectsCodemodeProvider = {
  /**
   * Create a project in the selected organization as the current user. Select the organization scope, not a project, personal scope, app workspace, or System; personal scopes have no projects. Omit slug to derive it from the name; slugs must be unique within the owner.
   * Requires `projects.create`.
   */
  create(input: ProjectsCreateInput): Promise<ProjectsCreateOutput>;
  /**
   * List projects in the selected organization, ordered by slug, including archived projects. Select the organization scope, not a project, personal scope, app workspace, or System; personal scopes have no projects. Resume with nextCursor and the same pageSize.
   * Requires `projects.read`.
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
