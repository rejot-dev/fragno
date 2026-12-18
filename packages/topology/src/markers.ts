import type { Site } from "./model.ts";
import { walk, type AstNode } from "./source/ast.ts";
import type { Project, SourceFile } from "./source/project.ts";

/**
 * A `@topology` comment. Markers that describe a boundary (`call`, `send`, `external`, `ignore`)
 * replace what the analysis derived for the node they precede; `allow` accepts the findings of a
 * rule inside it, for a reason; `once` says a loop runs its body once on the normal path, as a
 * retry does.
 */
export type Marker = { site: Site; node: AstNode | null; text: string } & MarkerDirective;

export type MarkerDirective =
  | { kind: "call"; locus: string; endpoint: string | null }
  | { kind: "send"; channel: string; locus: string; name: string }
  | { kind: "external"; system: string; operation: string }
  | { kind: "ignore"; reason: string }
  | { kind: "endpoint"; locus: string; name: string }
  | { kind: "budget"; hops: number | null; phases: number | null }
  | { kind: "allow"; rule: string; reason: string }
  | { kind: "once"; reason: string }
  | { kind: "invalid"; message: string };

const MARKER_PATTERN = /@topology\s+(\S+)(.*)$/;

export function readMarkers(project: Project, file: SourceFile): Marker[] {
  const pending: Array<{ marker: Marker; target: number }> = [];
  const comments = [...file.comments].sort((a, b) => a.start - b.start);

  comments.forEach((comment, index) => {
    const lines = comment.value.split("\n").map((line) => line.replace(/^\s*\*\s?/, "").trim());
    for (const line of lines) {
      const match = MARKER_PATTERN.exec(line);
      if (!match) {
        continue;
      }
      const [, keyword, rest] = match;
      pending.push({
        marker: {
          site: project.site(file, comment.start),
          node: null,
          text: line.slice(line.indexOf("@topology")),
          ...parseDirective(keyword, rest.trim()),
        },
        target: nextCodeOffset(file.text, comment.end, comments.slice(index + 1)),
      });
    }
  });

  if (pending.length === 0) {
    return [];
  }

  const byOffset = new Map<number, AstNode>();
  const targets = new Set(pending.map(({ target }) => target));
  walk(file.program, (node) => {
    if (node.type !== "Program" && targets.has(node.start) && !byOffset.has(node.start)) {
      byOffset.set(node.start, node);
    }
  });

  return pending.map(({ marker, target }) => ({ ...marker, node: byOffset.get(target) ?? null }));
}

/** The offset of the first code after `offset`, skipping whitespace and further comments. */
function nextCodeOffset(
  text: string,
  offset: number,
  laterComments: ReadonlyArray<{ start: number; end: number }>,
): number {
  let position = offset;
  let commentIndex = 0;
  for (;;) {
    while (position < text.length && /\s/.test(text[position])) {
      position += 1;
    }
    const comment = laterComments[commentIndex];
    if (comment?.start === position) {
      position = comment.end;
      commentIndex += 1;
      continue;
    }
    return position;
  }
}

function parseDirective(keyword: string, rest: string): MarkerDirective {
  const words = rest.length > 0 ? rest.split(/\s+/) : [];
  switch (keyword) {
    case "call":
      return words.length === 0
        ? { kind: "invalid", message: "`call` needs a locus: `@topology call <locus> [endpoint]`." }
        : {
            kind: "call",
            locus: words[0],
            endpoint: words.length > 1 ? words.slice(1).join(" ") : null,
          };
    case "send":
      return words.length < 3
        ? {
            kind: "invalid",
            message:
              "`send` needs a channel, a locus, and a name: `@topology send <channel> <locus> <name>`.",
          }
        : { kind: "send", channel: words[0], locus: words[1], name: words.slice(2).join(" ") };
    case "external":
      return words.length === 0
        ? {
            kind: "invalid",
            message: "`external` needs a system: `@topology external <system> [operation]`.",
          }
        : { kind: "external", system: words[0], operation: words.slice(1).join(" ") || "call" };
    case "ignore":
      return words.length === 0
        ? { kind: "invalid", message: "`ignore` needs a reason: `@topology ignore <reason>`." }
        : { kind: "ignore", reason: rest };
    case "endpoint":
      return words.length < 2
        ? {
            kind: "invalid",
            message: "`endpoint` needs a locus and a name: `@topology endpoint <locus> <name>`.",
          }
        : { kind: "endpoint", locus: words[0], name: words.slice(1).join(" ") };
    case "once":
      return words.length === 0
        ? { kind: "invalid", message: "`once` needs a reason: `@topology once <reason>`." }
        : { kind: "once", reason: rest };
    case "allow":
      return words.length < 2
        ? {
            kind: "invalid",
            message: "`allow` needs a rule and a reason: `@topology allow <rule> <reason>`.",
          }
        : { kind: "allow", rule: words[0], reason: words.slice(1).join(" ") };
    case "budget": {
      let hops: number | null = null;
      let phases: number | null = null;
      for (const word of words) {
        const match = /^(hops|phases)=(\d+)$/.exec(word);
        if (!match) {
          return {
            kind: "invalid",
            message: `Unknown budget \`${word}\`; use \`hops=<n>\` and \`phases=<n>\`.`,
          };
        }
        if (match[1] === "hops") {
          hops = Number(match[2]);
        } else {
          phases = Number(match[2]);
        }
      }
      return hops === null && phases === null
        ? { kind: "invalid", message: "`budget` needs `hops=<n>` or `phases=<n>`." }
        : { kind: "budget", hops, phases };
    }
    default:
      return {
        kind: "invalid",
        message: `Unknown marker \`${keyword}\`; use call, send, external, ignore, endpoint, budget, allow, or once.`,
      };
  }
}
