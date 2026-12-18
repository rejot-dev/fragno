import { visitExpanded, type Expanded } from "../analyze/expand.ts";
import type { AnalyzedEndpoint, Report } from "../analyze/report.ts";

/** A flowchart of the loci and the channels between them, counted by endpoint. */
export function renderMap(report: Report): string {
  const edges = new Map<
    string,
    {
      from: string;
      to: string;
      channel: string;
      mode: "call" | "send" | "replica";
      endpoints: Set<string>;
    }
  >();
  const used = new Set<string>();
  const addEdge = (
    from: string,
    to: string,
    channel: string,
    mode: "call" | "send" | "replica",
    endpoint: string,
  ) => {
    const key = `${from}\0${to}\0${channel}`;
    let edge = edges.get(key);
    if (!edge) {
      edge = { from, to, channel, mode, endpoints: new Set() };
      edges.set(key, edge);
    }
    edge.endpoints.add(endpoint);
    used.add(from);
    used.add(to);
  };
  for (const endpoint of report.endpoints) {
    used.add(endpoint.locus);
    visitExpanded(endpoint.tree, (node) => {
      if (node.kind === "hop") {
        addEdge(node.from, node.to, node.channel, "call", `${node.to} ${node.endpoint ?? "?"}`);
      } else if (node.kind === "background") {
        addEdge(node.from, node.to, node.channel, "send", node.name);
      } else if (node.kind === "external") {
        addEdge(node.locus, `external:${node.system}`, "external", "call", node.operation);
      }
    });
  }
  for (const replica of report.replicas) {
    const source = [...report.loci.values()].find(
      (locus) => locus.id === replica.source.locus || locus.aliases.includes(replica.source.locus),
    );
    addEdge(
      source?.id ?? replica.source.locus,
      replica.target,
      replica.channel,
      "replica",
      replica.source.store,
    );
  }

  const ids = new Map<string, string>();
  const nodeId = (locus: string) => {
    let id = ids.get(locus);
    if (!id) {
      id = `n${ids.size}`;
      ids.set(locus, id);
    }
    return id;
  };
  const lines = ["flowchart LR"];
  for (const locus of [...used].sort()) {
    const declaration = report.loci.get(locus)?.declaration;
    const label = escape(locus);
    const shape =
      declaration?.kind === "actor"
        ? `[("${label}")]`
        : declaration?.kind === "client"
          ? `(["${label}"])`
          : locus.startsWith("external:") || declaration?.kind === "external"
            ? `{{"${label}"}}`
            : `["${label}"]`;
    lines.push(`  ${nodeId(locus)}${shape}`);
  }
  for (const edge of edges.values()) {
    const arrow = edge.mode === "call" ? "-->" : "-.->";
    const label = escape(`${edge.channel} ×${edge.endpoints.size}`);
    lines.push(`  ${nodeId(edge.from)} ${arrow}|"${label}"| ${nodeId(edge.to)}`);
  }
  return lines.join("\n");
}

/** A sequence diagram of one endpoint's critical path, with background work as async messages. */
export function renderSequence(endpoint: AnalyzedEndpoint): string {
  const lines = ["sequenceDiagram", `  participant caller`];
  const participants = new Map<string, string>([["caller", "caller"]]);
  const participant = (locus: string) => {
    let id = participants.get(locus);
    if (!id) {
      id = `p${participants.size}`;
      participants.set(locus, id);
      lines.push(`  participant ${id} as ${escape(locus)}`);
    }
    return id;
  };
  const body: string[] = [];
  const self = participant(endpoint.locus);
  body.push(`  caller->>${self}: ${escape(endpoint.name)}`);
  const walk = (node: Expanded, locus: string, indent: string) => {
    switch (node.kind) {
      case "seq":
        node.items.forEach((item) => {
          walk(item, locus, indent);
        });
        return;
      case "par":
      case "alt": {
        const visible = node.items.filter((item) => item.kind !== "none");
        if (visible.length === 0) {
          return;
        }
        const keyword =
          node.kind === "par" ? "par" : visible.length < node.items.length ? "opt" : "alt";
        if (keyword === "opt") {
          body.push(`${indent}opt sometimes`);
          visible.forEach((item) => {
            walk(item, locus, `${indent}  `);
          });
          body.push(`${indent}end`);
          return;
        }
        visible.forEach((item, index) => {
          body.push(`${indent}${index === 0 ? keyword : node.kind === "par" ? "and" : "else"}`);
          walk(item, locus, `${indent}  `);
        });
        body.push(`${indent}end`);
        return;
      }
      case "loop":
        body.push(`${indent}loop for each (${node.mode})`);
        walk(node.body, locus, `${indent}  `);
        body.push(`${indent}end`);
        return;
      case "hop": {
        const from = participant(node.from);
        const to = participant(node.to);
        body.push(`${indent}${from}->>${to}: ${escape(node.endpoint ?? "?")}`);
        walk(node.body, node.to, indent);
        body.push(`${indent}${to}-->>${from}: `);
        return;
      }
      case "background":
        body.push(
          `${indent}${participant(node.from)}-)${participant(node.to)}: ${escape(node.name)}`,
        );
        return;
      case "unit-of-work": {
        const reads = new Set<string>();
        const writes = new Set<string>();
        visitExpanded(node, (inner, inBackground) => {
          if (inner.kind === "access" && !inBackground) {
            (inner.access.operation === "read" ? reads : writes).add(inner.access.entity);
          }
        });
        const parts = [
          reads.size > 0 ? `read ${[...reads].join(", ")}` : null,
          writes.size > 0 ? `write ${[...writes].join(", ")}` : null,
        ].filter(Boolean);
        body.push(
          `${indent}Note over ${participant(node.locus)}: ${escape(parts.join(" · ") || "unit of work")}`,
        );
        visitExpanded(node, (inner, inBackground) => {
          if (inner.kind === "background" && !inBackground) {
            body.push(
              `${indent}${participant(inner.from)}-)${participant(inner.to)}: ${escape(inner.name)}`,
            );
          }
        });
        return;
      }
      case "external":
        body.push(
          `${indent}${participant(locus)}->>${participant(`external:${node.system}`)}: ${escape(node.operation)}`,
        );
        return;
      case "access":
      case "none":
      case "opaque":
        return;
    }
  };
  walk(endpoint.tree, endpoint.locus, "  ");
  body.push(`  ${self}-->>caller: `);
  return [...lines, ...body].join("\n");
}

function escape(text: string): string {
  return text.replace(/"/g, "'").replace(/[;#]/g, " ");
}
