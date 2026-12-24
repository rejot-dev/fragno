import { describe, expect, test } from "vitest";

import { sha256Hex } from "./crypto";

const TEXT_ENCODER = new TextEncoder();

describe("crypto utilities", () => {
  test("hashes only the addressed Uint8Array view", async () => {
    const padded = TEXT_ENCODER.encode("xabcx");

    await expect(sha256Hex(padded.subarray(1, 4))).resolves.toBe(
      "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad",
    );
  });
});
