import { createContext, use, useEffect, useState, type ReactNode } from "react";

import type { ExplorerStatus } from "../../src/explore/server.ts";
import type { EndpointDetail, ExplorerReport } from "../../src/explore/view.ts";

type Explorer = {
  report: ExplorerReport | null;
  /** Why the newest report could not be fetched; `report` is then an older one, or null. */
  reportError: string | null;
  status: ExplorerStatus;
};

const ExplorerContext = createContext<Explorer>({
  report: null,
  reportError: null,
  status: { version: 0, analyzing: true, error: null },
});

/** Follows the server's analyses: fetches the report again whenever a new one is done. */
export function ExplorerProvider({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<ExplorerStatus>({
    version: 0,
    analyzing: true,
    error: null,
  });
  const [report, setReport] = useState<ExplorerReport | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);

  useEffect(() => {
    const events = new EventSource("/api/events");
    events.addEventListener("message", (event: MessageEvent<string>) => {
      setStatus(JSON.parse(event.data) as ExplorerStatus);
    });
    return () => {
      events.close();
    };
  }, []);

  useEffect(() => {
    let current = true;
    // Version 0 is the first analysis, still running.
    if (status.version > 0) {
      fetchReport().then(
        (next) => {
          if (current) {
            setReport(next);
            setReportError(null);
          }
        },
        (error: unknown) => {
          if (current) {
            setReportError(error instanceof Error ? error.message : String(error));
          }
        },
      );
    }
    return () => {
      current = false;
    };
  }, [status.version]);

  return <ExplorerContext value={{ report, reportError, status }}>{children}</ExplorerContext>;
}

async function fetchReport(): Promise<ExplorerReport> {
  const response = await fetch("/api/report");
  if (!response.ok) {
    throw new Error(`The server answered HTTP ${response.status}.`);
  }
  return (await response.json()) as ExplorerReport;
}

export function useExplorerStatus(): ExplorerStatus {
  return use(ExplorerContext).status;
}

/** The report, or null before the first analysis is done. */
export function useOptionalReport(): ExplorerReport | null {
  return use(ExplorerContext).report;
}

export function useReportError(): string | null {
  return use(ExplorerContext).reportError;
}

/** The report; pages render only once there is one. */
export function useReport(): ExplorerReport {
  const { report } = use(ExplorerContext);
  if (!report) {
    throw new Error("useReport needs a report; the shell renders pages only once it has one.");
  }
  return report;
}

const details = new Map<string, Promise<EndpointDetail | null>>();

/** An endpoint of the current report, for `use` under a Suspense boundary. */
export function endpointDetail(version: number, id: string): Promise<EndpointDetail | null> {
  const key = `${version} ${id}`;
  let detail = details.get(key);
  if (!detail) {
    for (const stale of details.keys()) {
      if (!stale.startsWith(`${version} `)) {
        details.delete(stale);
      }
    }
    detail = fetch(`/api/endpoint?id=${encodeURIComponent(id)}`).then(async (response) =>
      response.ok ? ((await response.json()) as EndpointDetail) : null,
    );
    details.set(key, detail);
  }
  return detail;
}
