import { customValue, isLibraryValue, unknownValue, type Value } from "../interpret/values.ts";
import { noEffect, type Effect } from "../model.ts";
import {
  defineRecognizer,
  type CallSite,
  type EvaluationContext,
  type Recognizer,
} from "../recognizer.ts";
import type { TopologyDefinition } from "../topology.ts";

const NAME = "external-packages";

/** The system of `fetch` calls to hosts no external system declares. */
const HTTP = "http";

/** A client of an external system, and the members walked from it, like `resend.emails.send`. */
type Client = { system: string; path: readonly string[] };

/**
 * Calls to external systems: through their SDKs, by the packages that hold them, and through
 * `fetch`, by the hosts they serve.
 *
 * An SDK's values are clients: its exports and what is walked from them. A call the code waits for
 * (awaits, returns, iterates, chains `.then` on) is a round trip to the system, and returns data; one
 * it does not wait for makes another client, like `new Resend(key)` or `Octokit.defaults(...)`.
 * Operations a system declares `local`, like verifying a webhook's signature, never leave the
 * process. A client a round trip returns, like `await app.getInstallationOctokit(id)`, is data too:
 * telling it from the data would take the SDK's types.
 */
export function externalPackages(externals: TopologyDefinition["externals"]): Recognizer {
  const byPackage = new Map(
    Object.entries(externals).flatMap(([system, { packages }]) =>
      packages.map((pkg) => [pkg, system] as const),
    ),
  );
  const systemOfPackage = (specifier: string): string | null =>
    byPackage.get(specifier) ??
    [...byPackage].find(([pkg]) => specifier.startsWith(`${pkg}/`))?.[1] ??
    null;
  const local = (system: string, operation: string) =>
    externals[system]?.local.includes(operation) ?? false;
  const client = (value: Value): Client | null =>
    value.kind === "custom" && value.recognizer === NAME ? (value.data as Client) : null;

  const call = (
    site: CallSite,
    context: EvaluationContext,
    target: Client,
  ): { value: Value; effect: Effect } => {
    const operation = target.path.join(".");
    if (site.construct || !context.awaited(site.node) || local(target.system, operation)) {
      return {
        value: customValue(NAME, "client", { system: target.system, path: [] }),
        effect: noEffect,
      };
    }
    return {
      value: unknownValue,
      effect: { kind: "external", system: target.system, operation, site: context.site(site.node) },
    };
  };

  return defineRecognizer({
    name: NAME,
    libraries: [...byPackage.keys()],
    member(site) {
      const from = client(site.object);
      return from
        ? customValue(NAME, "client", { system: from.system, path: [...from.path, site.property] })
        : null;
    },
    call(site, context) {
      const { callee } = site;
      if (isFetch(callee)) {
        const url = site.args[0] ?? unknownValue;
        const host = hostOf(url);
        const relative = relativePath(url);
        // A URL an SDK made, like a presigned one, belongs to its system.
        const made = client(url);
        const effect: Effect = relative
          ? {
              kind: "opaque",
              reason: `fetch of ${relative} on its own origin, whichever serves it`,
              site: context.site(site.node),
            }
          : {
              kind: "external",
              system: made?.system ?? (host ? externalSystemOfHost(externals, host) : HTTP),
              operation: host ?? "fetch",
              site: context.site(site.node),
            };
        return { value: unknownValue, effect };
      }
      if (callee.kind === "library") {
        const system = systemOfPackage(callee.specifier);
        return system ? call(site, context, { system, path: callee.path }) : null;
      }
      const target = client(callee);
      return target ? call(site, context, target) : null;
    },
  });
}

/** The external system that serves a host: the one that declares it, or a domain it is under. */
export function externalSystemOfHost(
  externals: TopologyDefinition["externals"],
  host: string,
): string {
  const systems = Object.entries(externals);
  return (
    systems.find(([, { hosts }]) => hosts.includes(host))?.[0] ??
    systems.find(([, { hosts }]) => hosts.some((declared) => host.endsWith(`.${declared}`)))?.[0] ??
    HTTP
  );
}

function isFetch(callee: Value): boolean {
  return (
    isLibraryValue(callee, "global", ["fetch"]) ||
    isLibraryValue(callee, "global", ["globalThis", "fetch"]) ||
    isLibraryValue(callee, "global", ["self", "fetch"])
  );
}

/** The path a URL value starts with when it is relative to the page's origin, like `/api/x`. */
function relativePath(input: Value): string | null {
  const url = input.kind === "request" ? input.href : input;
  const candidates = url.kind === "string" ? url.values : url.kind === "prefix" ? url.prefixes : [];
  const relative = candidates.find(
    (candidate) => candidate.startsWith("/") && !candidate.startsWith("//"),
  );
  return relative ?? null;
}

/** The host a URL value names, when it is known: from the whole URL, or how it starts. */
function hostOf(input: Value): string | null {
  const url = input.kind === "request" ? input.href : input;
  const candidates = url.kind === "string" ? url.values : url.kind === "prefix" ? url.prefixes : [];
  for (const candidate of candidates) {
    // A prefix names its host only once something follows the host.
    const text = url.kind === "string" ? `${candidate}/` : candidate;
    const match = /^[a-z][a-z0-9+.-]*:\/\/([^/:?#]+)[/:?#]/i.exec(text);
    if (match) {
      return match[1].toLowerCase();
    }
  }
  return null;
}
