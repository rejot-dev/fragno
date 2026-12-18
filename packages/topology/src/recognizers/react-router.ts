import { join } from "node:path";

import {
  customValue,
  isLibraryValue,
  mergeValues,
  unknownValue,
  type Value,
} from "../interpret/values.ts";
import { noEffect, par, seq, type Effect } from "../model.ts";
import { defineRecognizer, type FinishContext, type Recognizer } from "../recognizer.ts";

const NAME = "react-router";
const ROUTES_SPECIFIER = "@react-router/dev/routes";

type RouteEntry = {
  /** The path segment; null for a layout, which adds none. */
  path: string | null;
  file: string;
  children: RouteEntry[];
};

export type ReactRouterOptions = {
  /** The route config module, relative to the topology file. */
  routes: string;
  /** The directory route files are relative to, relative to the topology file. */
  appDirectory: string;
  /** The locus loaders and actions run in. */
  locus: string;
  /**
   * The function that serves requests and fills the router context loaders read, like a Worker's
   * default export's `fetch`: its module, relative to the topology file, and its export's path.
   */
  requestHandler: { module: string; export: readonly string[] };
};

/**
 * React Router in framework mode: a navigation runs the matched routes' middleware in order, then
 * their loaders in parallel; a submission runs the middleware, then the action. What the request
 * handler `set`s in the router context, `context.get` reads in loaders, actions, and middleware.
 */
export function reactRouter(options: ReactRouterOptions): Recognizer {
  /** What the request handler sets, by context: `createContext()`'s site. */
  const contextValues = new Map<string, Value>();
  const contextKey = (value: Value | undefined): string | null =>
    value?.kind === "custom" && value.recognizer === NAME && value.tag === "context"
      ? (value.data as string)
      : null;

  const route = (value: Value): RouteEntry | null =>
    value.kind === "custom" && value.recognizer === NAME && value.tag === "route"
      ? (value.data as RouteEntry)
      : null;

  const childrenOf = (value: Value | undefined): RouteEntry[] =>
    value?.kind === "array" ? value.elements.flatMap((element) => route(element) ?? []) : [];

  return defineRecognizer({
    name: NAME,
    libraries: [
      "@react-router/dev",
      "react-router",
      "@react-router/cloudflare",
      "@react-router/node",
    ],
    call(site, context) {
      const { callee, args, property } = site;
      if (isLibraryValue(callee, "react-router", ["createContext"])) {
        const { file, line, column } = context.site(site.node);
        return {
          value: customValue(NAME, "context", `${file}:${line}:${column}`),
          effect: noEffect,
        };
      }
      const key = contextKey(args[0]);
      if (key && property === "set") {
        const known = contextValues.get(key) ?? unknownValue;
        contextValues.set(key, mergeValues([known, args[1] ?? unknownValue]));
        return { value: unknownValue, effect: noEffect };
      }
      if (key && property === "get") {
        return { value: contextValues.get(key) ?? unknownValue, effect: noEffect };
      }
      if (
        callee.kind !== "library" ||
        callee.specifier !== ROUTES_SPECIFIER ||
        callee.path.length !== 1
      ) {
        return null;
      }
      const text = (index: number) => {
        const node = site.argNodes[index];
        const strings = node ? context.strings(node) : null;
        return strings?.length === 1 ? strings[0] : null;
      };
      const lastArray = [...args].reverse().find((arg) => arg.kind === "array");
      switch (callee.path[0]) {
        case "route": {
          const entry: RouteEntry = {
            path: text(0) ?? "?",
            file: text(1) ?? "?",
            children: childrenOf(lastArray),
          };
          return { value: customValue(NAME, "route", entry), effect: noEffect };
        }
        case "index":
          return {
            value: customValue(NAME, "route", { path: "", file: text(0) ?? "?", children: [] }),
            effect: noEffect,
          };
        case "layout": {
          const entry: RouteEntry = {
            path: null,
            file: text(0) ?? "?",
            children: childrenOf(lastArray),
          };
          return { value: customValue(NAME, "route", entry), effect: noEffect };
        }
        case "prefix": {
          const prefix = text(0) ?? "?";
          const prefixed = childrenOf(args[1]).map(
            (entry): RouteEntry => ({
              ...entry,
              path: entry.path === null ? null : joinPath(prefix, entry.path),
            }),
          );
          // Layouts under a prefix keep no path of their own; their children get it.
          const withPrefix = prefixed.map((entry) =>
            entry.path === null ? prefixChildren(entry, prefix) : entry,
          );
          return {
            value: {
              kind: "array",
              elements: withPrefix.map((entry) => customValue(NAME, "route", entry)),
            },
            effect: noEffect,
          };
        }
        default:
          return { value: unknownValue, effect: noEffect };
      }
    },
    finish(context) {
      // The request handler fills the router context before any route reads it.
      const [exportName, ...path] = options.requestHandler.export;
      let handler = exportName
        ? (context.moduleExports(options.requestHandler.module)?.get(exportName) ?? unknownValue)
        : unknownValue;
      for (const segment of path) {
        handler =
          handler.kind === "object"
            ? (handler.properties.get(segment) ?? unknownValue)
            : unknownValue;
      }
      context.summarize(handler, [unknownValue, unknownValue, unknownValue], null);

      const config = context.moduleExports(options.routes)?.get("default");
      if (config?.kind !== "array") {
        return;
      }
      const visit = (entry: RouteEntry, parentPath: string, chain: readonly string[]) => {
        const path = entry.path === null ? parentPath : joinPath(parentPath, entry.path);
        const file = join(options.appDirectory, entry.file);
        const nextChain = [...chain, file];
        if (entry.path !== null) {
          declareRoute(
            context,
            options.locus,
            `/${path}`.replace(/\/+$/, "") || "/",
            file,
            nextChain,
          );
        }
        for (const childEntry of entry.children) {
          visit(childEntry, path, nextChain);
        }
      };
      for (const element of config.elements) {
        const entry = route(element);
        if (entry) {
          visit(entry, "", []);
        }
      }
    },
  });
}

function declareRoute(
  context: FinishContext,
  locus: string,
  path: string,
  file: string,
  chain: readonly string[],
) {
  const exportsOf = (modulePath: string) =>
    context.moduleExports(modulePath) ?? new Map<string, Value>();
  const own = exportsOf(file);
  const middleware = () =>
    seq(
      chain.flatMap((modulePath) => {
        const functions = exportsOf(modulePath).get("middleware");
        return functions?.kind === "array"
          ? functions.elements.map((fn) =>
              context.summarize(fn, [unknownValue, unknownValue], null),
            )
          : [];
      }),
    );
  const loaders = chain.flatMap((modulePath) => {
    const loader = exportsOf(modulePath).get("loader");
    return loader?.kind === "function" ? [loader] : [];
  });
  const ownLoader = own.get("loader");
  if (loaders.length > 0 && ownLoader?.kind === "function") {
    context.declareEndpoint({
      locus,
      name: `navigate ${path}`,
      trigger: "navigation",
      site: context.functionSite(ownLoader) ?? { file, line: 0, column: 0 },
      body: context.lazy(
        (): Effect =>
          seq([
            middleware(),
            par(loaders.map((loader) => context.summarize(loader, [unknownValue], null))),
          ]),
      ),
      functionNode: ownLoader.node,
      route: { method: "GET", path, mount: "" },
      group: null,
    });
  }
  const action = own.get("action");
  if (action?.kind === "function") {
    context.declareEndpoint({
      locus,
      name: `submit ${path}`,
      trigger: "submission",
      site: context.functionSite(action) ?? { file, line: 0, column: 0 },
      body: context.lazy(() =>
        seq([middleware(), context.summarize(action, [unknownValue], null)]),
      ),
      functionNode: action.node,
      route: { method: "POST", path, mount: "" },
      group: null,
    });
  }
}

function prefixChildren(entry: RouteEntry, prefix: string): RouteEntry {
  return {
    ...entry,
    children: entry.children.map((childEntry) =>
      childEntry.path === null
        ? prefixChildren(childEntry, prefix)
        : { ...childEntry, path: joinPath(prefix, childEntry.path) },
    ),
  };
}

function joinPath(parent: string, segment: string): string {
  return [parent, segment].filter((part) => part.length > 0).join("/");
}
