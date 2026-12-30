/**
 * Per-file text filters: a Bloom filter over the grams of a file's lowercased text, which search
 * probes to skip files that cannot contain a keyword. A keyword matches when
 * `text.toLocaleLowerCase()` includes `keyword.toLocaleLowerCase()`, so the grams are taken from
 * that string, in UTF-16 code units, and every gram of a matching keyword is a gram of its file.
 *
 * The grams are every trigram, and the 5-grams that minimizers sample: the smallest 5-gram hash
 * of every window of four consecutive 5-grams. A keyword of at least 8 code units contains a whole
 * window, and its file contains the same window, so the two sample the same 5-gram. Trigrams alone
 * do not narrow large files, which contain every trigram of most words; the sampled 5-grams do,
 * and also find hex IDs, which contain every hex trigram.
 */

/** Bumped whenever filters are built differently; search scans files whose filter is older. */
export const TEXT_FILTER_VERSION = 1;

/** Filters up to this size are "small"; search reads them in larger pages. */
const SMALL_FILTER_BYTES = 16 * 1024;
// Caps how many filter bytes one search page holds: 500 small and 64 large filters, at most 8 MB
// and 12 MB, together well within a Worker isolate's 128 MB.
export const TEXT_FILTER_PAGE_ROWS = { small: 500, large: 64 } as const;

export type TextFilterSizeClass = keyof typeof TEXT_FILTER_PAGE_ROWS;

// About 1% false positives per gram while a file has room. Large logs hit the cap with ~2.5x more
// grams than that, where a keyword's many grams together still exclude most files.
const BITS_PER_GRAM = 10;
const MIN_FILTER_BYTES = 32;
const MAX_FILTER_BYTES = 192 * 1024;
// The first byte holds the number of bits each gram sets.
const HEADER_BYTES = 1;

const TRIGRAM_SEED = 0x2545f491;
const FIVE_GRAM_SEED = 0x6b43a9b5;
const ROLL_BASE = 0x01000193;
const MINIMIZER_WINDOW = 4;
const HLL_BITS = 11;
const HLL_SEED = 0x5bd1e995;

function mix(value: number) {
  let h = value;
  h ^= h >>> 16;
  h = Math.imul(h, 0x7feb352d);
  h ^= h >>> 15;
  h = Math.imul(h, 0x846ca68b);
  h ^= h >>> 16;
  return h >>> 0;
}

const ROLL_BASE_POW4 = Math.imul(Math.imul(ROLL_BASE, ROLL_BASE), Math.imul(ROLL_BASE, ROLL_BASE));

/** Visits every gram of `lower`, repeats included, without holding them. */
function forEachGram(lower: string, visit: (gram: number) => void) {
  for (let i = 0; i + 3 <= lower.length; i++) {
    const pair = (lower.charCodeAt(i) << 16) | lower.charCodeAt(i + 1);
    visit(mix(pair ^ mix(lower.charCodeAt(i + 2) ^ TRIGRAM_SEED)) & 0x3fffffff);
  }

  if (lower.length < 5 + MINIMIZER_WINDOW - 1) {
    return;
  }
  // A rolling hash of each 5-gram, and the last four of them; each window's smallest is sampled,
  // and a run of windows sharing it is sampled once.
  const window = new Uint32Array(MINIMIZER_WINDOW);
  let rolling = 0;
  for (let j = 0; j < 5; j++) {
    rolling = (Math.imul(rolling, ROLL_BASE) + lower.charCodeAt(j)) | 0;
  }
  let last = -1;
  for (let i = 0; i + 5 <= lower.length; i++) {
    if (i > 0) {
      rolling =
        (Math.imul((rolling - Math.imul(lower.charCodeAt(i - 1), ROLL_BASE_POW4)) | 0, ROLL_BASE) +
          lower.charCodeAt(i + 4)) |
        0;
    }
    window[i % MINIMIZER_WINDOW] = mix(rolling ^ FIVE_GRAM_SEED) & 0x3fffffff;
    if (i < MINIMIZER_WINDOW - 1) {
      continue;
    }
    let smallest = window[0];
    for (let j = 1; j < MINIMIZER_WINDOW; j++) {
      smallest = Math.min(smallest, window[j]);
    }
    if (smallest !== last) {
      visit(smallest);
      last = smallest;
    }
  }
}

/** Estimates how many distinct grams `lower` has in 2 KB, so sizing a filter holds none of them. */
function estimateDistinctGrams(lower: string) {
  const registers = new Uint8Array(1 << HLL_BITS);
  forEachGram(lower, (gram) => {
    const hash = mix(gram ^ HLL_SEED);
    const register = hash >>> (32 - HLL_BITS);
    const rank = Math.clz32((hash << HLL_BITS) | (1 << (HLL_BITS - 1))) + 1;
    if (rank > registers[register]) {
      registers[register] = rank;
    }
  });
  const count = registers.length;
  let sum = 0;
  let zeros = 0;
  for (const rank of registers) {
    sum += 2 ** -rank;
    if (rank === 0) {
      zeros++;
    }
  }
  const estimate = ((0.7213 / (1 + 1.079 / count)) * count * count) / sum;
  // Linear counting is more accurate while many registers are still empty.
  return estimate <= 2.5 * count && zeros > 0 ? count * Math.log(count / zeros) : estimate;
}

function forEachBit(gram: number, k: number, bits: number, visit: (bit: number) => boolean) {
  const h1 = mix(gram ^ 0x9e3779b9);
  const h2 = mix(gram ^ 0x7f4a7c15) | 1;
  for (let i = 0; i < k; i++) {
    if (!visit(((h1 + Math.imul(i, h2)) >>> 0) % bits)) {
      return false;
    }
  }
  return true;
}

export type BuiltTextFilter = { filter: Uint8Array; sizeClass: TextFilterSizeClass };

/** Builds the filter of a file's text in two passes over it, holding only the filter. */
export function buildTextFilter(text: string): BuiltTextFilter {
  const lower = text.toLocaleLowerCase();
  const grams = Math.max(1, estimateDistinctGrams(lower));
  const bytes = Math.min(
    MAX_FILTER_BYTES,
    Math.max(MIN_FILTER_BYTES, Math.ceil((grams * BITS_PER_GRAM) / 8)),
  );
  const bits = bytes * 8;
  const k = Math.min(8, Math.max(1, Math.round((bits / grams) * Math.LN2)));
  const filter = new Uint8Array(HEADER_BYTES + bytes);
  filter[0] = k;
  forEachGram(lower, (gram) => {
    forEachBit(gram, k, bits, (bit) => {
      filter[HEADER_BYTES + (bit >>> 3)] |= 1 << (bit & 7);
      return true;
    });
  });
  return { filter, sizeClass: bytes <= SMALL_FILTER_BYTES ? "small" : "large" };
}

/** What search probes for one keyword: its grams, or nothing when every file may contain it. */
export type TextFilterProbe = { grams: number[] } | null;

export function textFilterProbe(keyword: string, caseSensitive: boolean): TextFilterProbe {
  // Lowercasing turns Σ into ς or σ depending on what follows it, so a case-sensitive match of a
  // keyword with Σ need not survive lowercasing; every other character lowercases on its own.
  if (caseSensitive && keyword.includes("Σ")) {
    return null;
  }
  const lower = keyword.toLocaleLowerCase();
  if (lower.length < 3) {
    return null;
  }
  const grams = new Set<number>();
  forEachGram(lower, (gram) => {
    grams.add(gram);
  });
  return { grams: [...grams] };
}

/** Whether a file with this filter may contain the probe's keyword; false means it cannot. */
export function textFilterMayContain(filter: Uint8Array, probe: TextFilterProbe) {
  if (probe === null) {
    return true;
  }
  const k = filter[0];
  const bits = (filter.byteLength - HEADER_BYTES) * 8;
  return probe.grams.every((gram) =>
    forEachBit(
      gram,
      k,
      bits,
      (bit) => (filter[HEADER_BYTES + (bit >>> 3)] & (1 << (bit & 7))) !== 0,
    ),
  );
}
