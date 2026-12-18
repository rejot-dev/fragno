import type { Site } from "../model.ts";
import { child, children, keyName, walk, type AstNode } from "../source/ast.ts";
import type { Project } from "../source/project.ts";

/** Where the topology file declares each of its entries, by name, and its replicas, in order. */
export type DeclarationSites = {
  loci: ReadonlyMap<string, Site>;
  descriptions: ReadonlyMap<string, Site>;
  channels: ReadonlyMap<string, Site>;
  externals: ReadonlyMap<string, Site>;
  replicas: readonly Site[];
};

const RECORDS = ["loci", "descriptions", "channels", "externals"] as const;

/**
 * Finds the topology's definition, the object literal with `recognizers` and `loci`, and where each
 * entry of it is written. Entries it cannot see, like those spread in from elsewhere, have none.
 */
export function declarationSites(project: Project, path: string): DeclarationSites {
  const file = project.file(path);
  const sites = {
    loci: new Map<string, Site>(),
    descriptions: new Map<string, Site>(),
    channels: new Map<string, Site>(),
    externals: new Map<string, Site>(),
    replicas: [] as Site[],
  };
  if (!file) {
    return sites;
  }
  let definition: Map<string, Entry> | null = null;
  walk(file.program, (node) => {
    if (definition || node.type !== "ObjectExpression") {
      return !definition;
    }
    const properties = objectProperties(node);
    if (properties.has("recognizers") && properties.has("loci")) {
      definition = properties;
      return false;
    }
    return true;
  });
  // TypeScript cannot see the walk's callback assign it.
  const found = definition as Map<string, Entry> | null;
  if (!found) {
    return sites;
  }
  for (const record of RECORDS) {
    const value = found.get(record)?.value;
    if (value?.type === "ObjectExpression") {
      for (const [name, entry] of objectProperties(value)) {
        sites[record].set(name, project.site(file, entry.property.start));
      }
    }
  }
  const replicas = found.get("replicas")?.value;
  if (replicas?.type === "ArrayExpression") {
    sites.replicas = children(replicas, "elements").map((element) =>
      project.site(file, element.start),
    );
  }
  return sites;
}

/** A property of an object literal: where it is written, and its value. */
type Entry = { property: AstNode; value: AstNode };

/** An object literal's properties with static keys, by key. */
function objectProperties(node: AstNode): Map<string, Entry> {
  const properties = new Map<string, Entry>();
  for (const property of children(node, "properties")) {
    const key = property.type === "Property" ? child(property, "key") : null;
    const name = key ? keyName(key, property["computed"] === true) : null;
    const value = child(property, "value");
    if (name && value) {
      properties.set(name, { property, value });
    }
  }
  return properties;
}
