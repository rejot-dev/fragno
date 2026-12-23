import type { HttpRequest } from "../model.ts";
import type { AstNode } from "../source/ast.ts";
import type { ModuleRecord, Scope } from "./scope.ts";

/**
 * What the analysis knows about a runtime value. Most values are `unknown`: the analysis tracks only
 * what decides where calls go.
 */
export type Value =
  | UnknownValue
  | StringValue
  | PrefixValue
  | RequestValue
  | FunctionValue
  | NativeValue
  | ClassValue
  | InstanceValue
  | ObjectValue
  | ArrayValue
  | LibraryValue
  | NamespaceValue
  | CustomValue;

export type UnknownValue = { kind: "unknown" };

/** A string that is one of finitely many known values. */
export type StringValue = { kind: "string"; values: readonly string[] };

/** A string known only by how it starts, like a URL built on a known origin. */
export type PrefixValue = { kind: "prefix"; prefixes: readonly string[] };

/**
 * A `URL`, or a `Request` for one, with what is known of it: its `href` as far as it is known, and
 * its path even when its origin is not, as in `new URL("/api/x", request.url)`. Like a URL, it
 * changes when code sets its `pathname`.
 */
export type RequestValue = {
  kind: "request";
  href: Value;
  path: string | null;
  /** A URL has none; a request's is null when it may be any, as a forwarded request's. */
  method: { of: "url" } | { of: "request"; method: string | null };
};

/** A function of the analyzed code, closed over the scope it was created in. */
export type FunctionValue = {
  kind: "function";
  node: AstNode;
  name: string;
  module: ModuleRecord;
  scope: Scope;
  /** An arrow function's `this`, captured where it was created; null for other functions. */
  boundThis: Value | null;
};

/** A function a recognizer implements, such as an API's identity helper. */
export type NativeValue = {
  kind: "native";
  name: string;
  call: (args: readonly Value[]) => Value;
};

export type ClassValue = {
  kind: "class";
  node: AstNode;
  name: string;
  module: ModuleRecord;
  scope: Scope;
};

/**
 * An object of a class of the analyzed code. Each `new` with other arguments makes another, with
 * the fields its constructor assigns; one instance per class stands for objects the analysis did not
 * see constructed, like a Durable Object or a field's declared type.
 */
export type InstanceValue = { kind: "instance"; class: ClassValue; fields: Map<string, Value> };

export type ObjectValue = { kind: "object"; properties: Map<string, Value> };

export type ArrayValue = { kind: "array"; elements: Value[] };

/** A value imported from a module the analysis does not read, like `defineFragment` or `Promise`. */
export type LibraryValue = { kind: "library"; specifier: string; path: readonly string[] };

export type NamespaceValue = { kind: "namespace"; module: ModuleRecord };

/** A value only a recognizer understands, such as a Durable Object stub. */
export type CustomValue = { kind: "custom"; recognizer: string; tag: string; data: unknown };

export const unknownValue: UnknownValue = { kind: "unknown" };

export function stringValue(values: readonly string[]): StringValue {
  return { kind: "string", values: [...new Set(values)] };
}

export function customValue(recognizer: string, tag: string, data: unknown): CustomValue {
  return { kind: "custom", recognizer, tag, data };
}

export function objectValue(entries: Record<string, Value>): ObjectValue {
  return { kind: "object", properties: new Map(Object.entries(entries)) };
}

export function nativeValue(name: string, call: (args: readonly Value[]) => Value): NativeValue {
  return { kind: "native", name, call };
}

/** The value of `import { x } from "library"` or a global, matched by specifier and member path. */
export function isLibraryValue(value: Value, specifier: string, path: readonly string[]): boolean {
  return (
    value.kind === "library" &&
    value.specifier === specifier &&
    value.path.length === path.length &&
    value.path.every((segment, index) => segment === path[index])
  );
}

/** One value for two that may each be the outcome, keeping what is known. */
export function mergeValues(values: readonly Value[]): Value {
  const known = values.filter((value) => value.kind !== "unknown");
  if (known.length === 0) {
    return unknownValue;
  }
  if (known.every((value) => value.kind === "string")) {
    return stringValue(known.flatMap((value) => value.values));
  }
  if (known.length > 1 && known.every((value) => value.kind === "object")) {
    const names = new Set(known.flatMap((value) => [...value.properties.keys()]));
    return {
      kind: "object",
      properties: new Map(
        [...names].map((name) => [
          name,
          mergeValues(known.map((value) => value.properties.get(name) ?? unknownValue)),
        ]),
      ),
    };
  }
  return known[0];
}

/** The path of a URL that is known, or known to start with this, up to its query; null if unknown. */
export function urlPath(url: Value): string | null {
  if (url.kind === "request") {
    return url.path;
  }
  const candidates = url.kind === "string" ? url.values : url.kind === "prefix" ? url.prefixes : [];
  const paths = new Set<string>();
  for (const candidate of candidates) {
    const rest = /^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i.exec(candidate)?.[0];
    const path = rest === undefined ? candidate : candidate.slice(rest.length);
    const end = path.search(/[?#]/);
    // A prefix's path is whole only once its query or fragment starts.
    if (!path.startsWith("/") || (url.kind === "prefix" && end < 0)) {
      return null;
    }
    paths.add(end < 0 ? path : path.slice(0, end));
  }
  return paths.size === 1 ? [...paths][0] : null;
}

/**
 * What is known of the HTTP request `fetch(input, init)` sends: its method and path. Null without
 * a path, which is what routes are matched by.
 */
export function httpRequestOf(input: Value, init: Value | null): HttpRequest | null {
  const path = urlPath(input);
  if (path === null) {
    return null;
  }
  const named = init?.kind === "object" ? init.properties.get("method") : undefined;
  if (named?.kind === "string" && named.values.length === 1) {
    return { method: named.values[0].toUpperCase(), path };
  }
  if (input.kind === "request" && input.method.of === "request") {
    return { method: input.method.method, path };
  }
  // Init the analysis cannot read, like the request a proxy forwards, may carry any method.
  return { method: init === null || init.kind === "object" ? "GET" : null, path };
}
