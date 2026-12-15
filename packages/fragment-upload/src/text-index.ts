export type TextIndexOptions = {
  /**
   * Turning indexing off freezes the index: writes no longer index files, while deleting a file
   * still removes its index. Turning it back on indexes files as they are next written.
   */
  enabled?: boolean;
  minTermLength?: number;
  maxTermLength?: number;
  /**
   * Most distinct terms a file's index holds; defaults to 2,000. A file with more is not indexed,
   * and search scans it instead. One indexing run writes and deletes up to this many rows, so it
   * bounds the memory indexing takes.
   */
  maxTerms?: number;
};

export type BuiltTextIndex = {
  contentHash: string;
  byteLength: number;
  /** Each distinct term's number of occurrences, or null when the file has more than `maxTerms`. */
  termCounts: Map<string, number> | null;
};

export type StateSearchOptions = {
  caseSensitive?: boolean;
  regex?: boolean;
  wholeWord?: boolean;
  contextBefore?: number;
  contextAfter?: number;
  maxMatches?: number;
};

export type SearchTextContentOptions = StateSearchOptions & {
  startOffset?: number;
};

export type StateTextMatch = {
  path: string;
  line: number;
  column: number;
  startOffset: number;
  endOffset: number;
  text: string;
  lineText: string;
  contextBefore: string[];
  contextAfter: string[];
};

const DEFAULT_MIN_TERM_LENGTH = 2;
const DEFAULT_MAX_TERM_LENGTH = 128;
const DEFAULT_MAX_TERMS = 2_000;

export function textIndexMaxTerms(options: TextIndexOptions) {
  return options.maxTerms ?? DEFAULT_MAX_TERMS;
}
export const MAX_SEARCH_LINE_TEXT_LENGTH = 2048;
export const MAX_SEARCH_CONTEXT_LINE_LENGTH = 256;
const TEXT_CONTENT_TYPES = [
  "application/javascript",
  "application/json",
  "application/typescript",
  "application/xml",
  "application/x-javascript",
  "application/x-typescript",
  "image/svg+xml",
];

const tokenPattern = /[\p{L}\p{N}_$]+/gu;

export const normalizeTextIndexTerm = (term: string) => term.normalize("NFKC").toLowerCase();

export const extractTextIndexTerms = (
  text: string,
  options: Pick<TextIndexOptions, "minTermLength" | "maxTermLength"> = {},
): string[] => {
  const minTermLength = options.minTermLength ?? DEFAULT_MIN_TERM_LENGTH;
  const maxTermLength = options.maxTermLength ?? DEFAULT_MAX_TERM_LENGTH;
  const terms: string[] = [];

  for (const match of text.matchAll(tokenPattern)) {
    const rawTerm = match[0];
    if (rawTerm.length < minTermLength || rawTerm.length > maxTermLength) {
      continue;
    }
    terms.push(normalizeTextIndexTerm(rawTerm));
  }

  return terms;
};

/**
 * Picks the indexed term whose files are a superset of the files containing `keyword`. Terms
 * delimited on both sides inside the keyword are whole tokens in every matching file; an edge term
 * may continue past the keyword, as in `Connection` inside `createConnection`, so it is a fallback.
 * Null means the keyword has no indexable term and every file is a candidate.
 */
export const selectSearchCandidateTerm = (
  keyword: string,
  options: Pick<TextIndexOptions, "minTermLength" | "maxTermLength"> = {},
): string | null => {
  const minTermLength = options.minTermLength ?? DEFAULT_MIN_TERM_LENGTH;
  const maxTermLength = options.maxTermLength ?? DEFAULT_MAX_TERM_LENGTH;
  let interior: string | null = null;
  let edge: string | null = null;

  for (const match of keyword.matchAll(tokenPattern)) {
    const rawTerm = match[0];
    if (rawTerm.length < minTermLength || rawTerm.length > maxTermLength) {
      continue;
    }
    const start = match.index ?? 0;
    const isInterior = start > 0 && start + rawTerm.length < keyword.length;
    const term = normalizeTextIndexTerm(rawTerm);
    if (isInterior && term.length > (interior?.length ?? 0)) {
      interior = term;
    }
    if (!isInterior && term.length > (edge?.length ?? 0)) {
      edge = term;
    }
  }

  return interior ?? edge;
};

export const shouldIndexContentType = (contentType: string): boolean => {
  const normalized = contentType.split(";", 1)[0]?.trim().toLowerCase() ?? "";
  return normalized.startsWith("text/") || TEXT_CONTENT_TYPES.includes(normalized);
};

const hashBytes = (bytes: Uint8Array) => {
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;

  for (const byte of bytes) {
    hash ^= BigInt(byte);
    hash = (hash * prime) & mask;
  }

  return hash.toString(16).padStart(16, "0");
};

export const buildTextIndex = (
  bytes: Uint8Array,
  options: TextIndexOptions = {},
): BuiltTextIndex => {
  const text = new TextDecoder("utf-8", { fatal: false }).decode(bytes);
  const minTermLength = options.minTermLength ?? DEFAULT_MIN_TERM_LENGTH;
  const maxTermLength = options.maxTermLength ?? DEFAULT_MAX_TERM_LENGTH;
  const maxTerms = textIndexMaxTerms(options);
  const index = { contentHash: hashBytes(bytes), byteLength: bytes.byteLength };
  const termCounts = new Map<string, number>();

  for (const match of text.matchAll(tokenPattern)) {
    const rawTerm = match[0];
    if (rawTerm.length < minTermLength || rawTerm.length > maxTermLength) {
      continue;
    }

    const term = normalizeTextIndexTerm(rawTerm);
    const count = termCounts.get(term) ?? 0;
    // Stops at the first term past the limit, so a file of countless distinct terms, such as a
    // log of IDs, never holds them all in memory.
    if (count === 0 && termCounts.size === maxTerms) {
      return { ...index, termCounts: null };
    }
    termCounts.set(term, count + 1);
  }

  return { ...index, termCounts };
};

const isWordCharacter = (value: string) => /[\p{L}\p{N}_$]/u.test(value);

const isWholeWordMatch = (text: string, startOffset: number, endOffset: number) => {
  const before = startOffset > 0 ? text[startOffset - 1] : undefined;
  const after = endOffset < text.length ? text[endOffset] : undefined;
  return (!before || !isWordCharacter(before)) && (!after || !isWordCharacter(after));
};

export const getTextLineStarts = (text: string): number[] => {
  const starts = [0];
  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "\n") {
      starts.push(index + 1);
    }
  }
  return starts;
};

export const findTextLineIndex = (lineStarts: readonly number[], offset: number) => {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low <= high) {
    const middle = Math.floor((low + high) / 2);
    const start = lineStarts[middle] ?? 0;
    const next = lineStarts[middle + 1] ?? Number.POSITIVE_INFINITY;
    if (offset >= start && offset < next) {
      return middle;
    }
    if (offset < start) {
      high = middle - 1;
    } else {
      low = middle + 1;
    }
  }
  return lineStarts.length - 1;
};

const getLines = (text: string) => text.split(/\r?\n/);

const truncateSearchLine = (line: string, maxLength: number, focusOffset?: number): string => {
  if (line.length <= maxLength) {
    return line;
  }

  const ellipsis = "…";
  if (focusOffset === undefined) {
    return `${line.slice(0, maxLength - ellipsis.length)}${ellipsis}`;
  }

  const contentLength = maxLength - ellipsis.length * 2;
  const start = Math.min(
    line.length - contentLength,
    Math.max(0, focusOffset - Math.floor(contentLength / 2)),
  );
  const end = start + contentLength;
  return `${start > 0 ? ellipsis : ""}${line.slice(start, end)}${end < line.length ? ellipsis : ""}`;
};

/**
 * Finds occurrences of any keyword in text order. Where keywords overlap, the longest keyword at the
 * earliest offset wins and the overlapped keywords are not reported separately.
 */
export const searchTextContent = (
  path: string,
  text: string,
  keywords: readonly string[],
  options: SearchTextContentOptions = {},
): StateTextMatch[] => {
  const maxMatches = options.maxMatches ?? 50;
  const needles = keywords
    .filter((keyword) => keyword.length > 0)
    .map((keyword) => (options.caseSensitive ? keyword : keyword.toLocaleLowerCase()));
  if (maxMatches <= 0 || needles.length === 0) {
    return [];
  }

  if (options.regex) {
    throw new Error("TEXT_SEARCH_REGEX_UNSUPPORTED");
  }

  const haystack = options.caseSensitive ? text : text.toLocaleLowerCase();
  const lineStarts = getTextLineStarts(text);
  const lines = getLines(text);
  const matches: StateTextMatch[] = [];
  let searchOffset = Math.min(text.length, Math.max(0, Math.trunc(options.startOffset ?? 0)));
  // Each needle remembers its next occurrence so the text is scanned once per needle.
  const occurrences = needles.map((needle) => ({
    needle,
    offset: haystack.indexOf(needle, searchOffset),
  }));

  while (matches.length < maxMatches) {
    let startOffset = -1;
    let length = 0;
    for (const occurrence of occurrences) {
      if (occurrence.offset !== -1 && occurrence.offset < searchOffset) {
        occurrence.offset = haystack.indexOf(occurrence.needle, searchOffset);
      }
      if (
        occurrence.offset !== -1 &&
        (startOffset === -1 ||
          occurrence.offset < startOffset ||
          (occurrence.offset === startOffset && occurrence.needle.length > length))
      ) {
        startOffset = occurrence.offset;
        length = occurrence.needle.length;
      }
    }
    if (startOffset === -1) {
      break;
    }

    const endOffset = startOffset + length;
    searchOffset = Math.max(endOffset, startOffset + 1);

    if (options.wholeWord && !isWholeWordMatch(text, startOffset, endOffset)) {
      continue;
    }

    const lineIndex = findTextLineIndex(lineStarts, startOffset);
    const lineStart = lineStarts[lineIndex] ?? 0;
    const contextBefore = Math.max(0, options.contextBefore ?? 0);
    const contextAfter = Math.max(0, options.contextAfter ?? 0);

    matches.push({
      path,
      line: lineIndex + 1,
      column: startOffset - lineStart + 1,
      startOffset,
      endOffset,
      text: text.slice(startOffset, endOffset),
      lineText: truncateSearchLine(
        lines[lineIndex] ?? "",
        MAX_SEARCH_LINE_TEXT_LENGTH,
        startOffset - lineStart,
      ),
      contextBefore: lines
        .slice(Math.max(0, lineIndex - contextBefore), lineIndex)
        .map((line) => truncateSearchLine(line, MAX_SEARCH_CONTEXT_LINE_LENGTH)),
      contextAfter: lines
        .slice(lineIndex + 1, lineIndex + 1 + contextAfter)
        .map((line) => truncateSearchLine(line, MAX_SEARCH_CONTEXT_LINE_LENGTH)),
    });
  }

  return matches;
};

export const getStaticGlobPrefix = (glob: string) => {
  const normalized = glob.replace(/^\/+/, "");
  const wildcardIndex = normalized.search(/[!*?[{]/);
  const staticPart = wildcardIndex === -1 ? normalized : normalized.slice(0, wildcardIndex);
  const slashIndex = staticPart.lastIndexOf("/");
  if (wildcardIndex === -1) {
    return staticPart;
  }
  return slashIndex === -1 ? "" : staticPart.slice(0, slashIndex + 1);
};

const escapeRegex = (value: string) => value.replace(/[|\\{}()[\]^$+?.]/g, "\\$&");

export const globToRegExp = (glob: string) => {
  const normalized = glob.replace(/^\/+/, "");
  let pattern = "^";
  for (let index = 0; index < normalized.length; index += 1) {
    const char = normalized[index];
    const next = normalized[index + 1];
    const afterNext = normalized[index + 2];
    if (char === "*" && next === "*" && afterNext === "/") {
      pattern += "(?:.*/)?";
      index += 2;
      continue;
    }
    if (char === "*" && next === "*") {
      pattern += ".*";
      index += 1;
      continue;
    }
    if (char === "*") {
      pattern += "[^/]*";
      continue;
    }
    if (char === "?") {
      pattern += "[^/]";
      continue;
    }
    pattern += escapeRegex(char ?? "");
  }
  pattern += "$";
  return new RegExp(pattern);
};
