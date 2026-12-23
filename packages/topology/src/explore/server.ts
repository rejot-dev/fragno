import { readFile, stat } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { extname, join, normalize, sep } from "node:path";

import { analyzeTopology } from "../analyze/system.ts";
import type { TopologyDefinition } from "../topology.ts";
import { observe } from "../traces/observe.ts";
import { lastHours } from "../traces/trace.ts";
import { buildExplorer, type Explorer } from "./view.ts";

/** A topology to analyze, loaded afresh for each analysis: recognizers keep state while they run. */
export type LoadedTopology = {
  definition: TopologyDefinition;
  /** The file that defines it; its directory is the analyzed root. */
  file: string;
  /** Files that define the topology itself, watched besides the report's inputs. */
  files: readonly string[];
};

export type ExplorerOptions = {
  load: () => Promise<LoadedTopology>;
  host: string;
  port: number;
  /** The built web app. */
  webRoot: string;
  /** How far back to read recorded requests. */
  traceHours: number;
  /** How often to look for changed inputs. */
  pollMs: number;
};

/** Whether an analysis is running, and why the last one failed, if it did. */
export type ExplorerStatus = { version: number; analyzing: boolean; error: string | null };

export type RunningExplorer = { url: string; close(): Promise<void> };

const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".json": "application/json",
};

/**
 * Serves the explorer: its web app, the report, endpoint details, and a stream of status events.
 * Analyzes again whenever an input changes, keeping the last report when an analysis fails. Recorded
 * requests are no input, since a running server adds to them all the time: they are read again with
 * each analysis, and when the app asks for one.
 */
export async function serveExplorer(options: ExplorerOptions): Promise<RunningExplorer> {
  let explorer: Explorer | null = null;
  let status: ExplorerStatus = { version: 0, analyzing: true, error: null };
  let watched = new Map<string, number>();
  const listeners = new Set<ServerResponse>();

  const broadcast = () => {
    for (const listener of listeners) {
      listener.write(`data: ${JSON.stringify(status)}\n\n`);
    }
  };

  const analyze = async () => {
    status = { ...status, analyzing: true };
    broadcast();
    try {
      const loaded = await options.load();
      const report = analyzeTopology(loaded.definition, loaded.file);
      const { sources, readers } = loaded.definition.traces;
      const observations = sources[0]
        ? await observe(report, sources[0], readers, lastHours(options.traceHours))
        : null;
      const version = status.version + 1;
      explorer = buildExplorer(report, observations, version);
      watched = await modificationTimes([...loaded.files, ...report.inputs]);
      status = { version, analyzing: false, error: null };
    } catch (error) {
      status = {
        ...status,
        analyzing: false,
        error: error instanceof Error ? (error.stack ?? error.message) : String(error),
      };
    }
    broadcast();
  };

  await analyze();

  let refresh = false;
  let polling = false;
  const poll = setInterval(() => {
    if (polling) {
      return;
    }
    polling = true;
    void (async () => {
      const current = await modificationTimes([...watched.keys()]);
      if (refresh || [...watched].some(([file, time]) => current.get(file) !== time)) {
        refresh = false;
        await analyze();
      }
      polling = false;
    })();
  }, options.pollMs);

  const server = createServer((request, response) => {
    void handle(request, response).catch((error: unknown) => {
      response.writeHead(500, { "content-type": "text/plain" });
      response.end(String(error));
    });
  });

  const handle = async (request: IncomingMessage, response: ServerResponse) => {
    const url = new URL(request.url ?? "/", "http://explorer");
    switch (url.pathname) {
      case "/api/report":
        if (explorer) {
          sendJson(response, 200, explorer.report);
        } else {
          sendJson(response, 503, { error: status.error ?? "Not analyzed yet." });
        }
        return;
      case "/api/endpoint": {
        const detail = explorer?.endpoint(url.searchParams.get("id") ?? "") ?? null;
        if (detail) {
          sendJson(response, 200, detail);
        } else {
          sendJson(response, 404, { error: "No such endpoint." });
        }
        return;
      }
      case "/api/prompt": {
        // Findings and hotspots are numbered per analysis: one from an older one is another's.
        const version = Number(url.searchParams.get("version"));
        const finding = url.searchParams.get("finding");
        const hotspot = url.searchParams.get("hotspot");
        if (!explorer || version !== explorer.report.version) {
          sendText(response, 409, "The analysis changed since; copy the prompt again.");
          return;
        }
        const prompt =
          finding !== null
            ? explorer.prompt({ kind: "finding", id: Number(finding) })
            : hotspot !== null
              ? explorer.prompt({ kind: "hotspot", id: Number(hotspot) })
              : null;
        if (prompt === null) {
          sendText(response, 404, "No such finding or hotspot.");
        } else {
          sendText(response, 200, prompt);
        }
        return;
      }
      case "/api/refresh":
        if (request.method !== "POST") {
          sendText(response, 405, "Refresh with POST.");
          return;
        }
        refresh = true;
        sendText(response, 202, "Analyzing again.");
        return;
      case "/api/events":
        response.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        response.write(`data: ${JSON.stringify(status)}\n\n`);
        listeners.add(response);
        request.on("close", () => {
          listeners.delete(response);
        });
        return;
      default:
        await sendStatic(options.webRoot, url.pathname, response);
    }
  };

  await new Promise<void>((resolve) => {
    server.listen(options.port, options.host, resolve);
  });
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://${options.host}:${port}`,
    close: async () => {
      clearInterval(poll);
      for (const listener of listeners) {
        listener.end();
      }
      await new Promise<void>((resolve, reject) => {
        server.close((error) => {
          if (error) {
            reject(error);
          } else {
            resolve();
          }
        });
      });
    },
  };
}

async function modificationTimes(files: readonly string[]): Promise<Map<string, number>> {
  const times = await Promise.all(
    files.map(async (file) => {
      try {
        return [file, (await stat(file)).mtimeMs] as const;
      } catch {
        // A deleted input is a change, which a missing time records.
        return [file, -1] as const;
      }
    }),
  );
  return new Map(times);
}

function sendText(response: ServerResponse, status: number, body: string) {
  response.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  response.end(body);
}

function sendJson(response: ServerResponse, status: number, body: unknown) {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(body));
}

/** Serves the web app's files; any other path is a page of the app, so it gets the app. */
async function sendStatic(webRoot: string, pathname: string, response: ServerResponse) {
  const file = normalize(join(webRoot, decodeURIComponent(pathname)));
  const inRoot = file.startsWith(`${normalize(webRoot)}${sep}`);
  const asset = inRoot && extname(file) !== "" ? await readFile(file).catch(() => null) : null;
  if (asset) {
    response.writeHead(200, {
      "content-type": CONTENT_TYPES[extname(file)] ?? "application/octet-stream",
    });
    response.end(asset);
    return;
  }
  const index = await readFile(join(webRoot, "index.html")).catch(() => null);
  if (!index) {
    response.writeHead(404, { "content-type": "text/plain" });
    response.end("The explorer's web app is not built; run the package's build.");
    return;
  }
  response.writeHead(200, { "content-type": CONTENT_TYPES[".html"] });
  response.end(index);
}
