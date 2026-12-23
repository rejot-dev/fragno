const skillModules = import.meta.glob<string>(
  "../../../content/static/skills/**/*.{md,js,jsx,css,html,json}",
  {
    eager: true,
    query: "?raw",
    import: "default",
  },
);

export const GENERAL_SKILL_CONTENT: Record<string, string | Uint8Array> = Object.fromEntries(
  Object.entries(skillModules).map(([path, content]) => [
    path.replace("../../../content/static/", ""),
    content,
  ]),
);
