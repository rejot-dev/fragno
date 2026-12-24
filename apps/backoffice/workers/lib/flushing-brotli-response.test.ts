import { afterEach, assert, describe, expect, test, vi } from "vitest";

import { acceptsBrotli, compressStreamingResponse } from "./flushing-brotli-response";

const encoder = new TextEncoder();

afterEach(() => {
  vi.restoreAllMocks();
});

/** A body the test writes to frame by frame, as the outbox stream does. */
function writableBody() {
  let controller!: ReadableStreamDefaultController<Uint8Array>;
  let cancelled: unknown = "not cancelled";
  const body = new ReadableStream<Uint8Array>({
    start(streamController) {
      controller = streamController;
    },
    cancel(reason) {
      cancelled = reason;
    },
  });
  return {
    body,
    write: (text: string) => {
      controller.enqueue(encoder.encode(text));
    },
    close: () => {
      controller.close();
    },
    cancelled: () => cancelled,
  };
}

const frames = (count: number) =>
  Array.from({ length: count }, (_, index) =>
    JSON.stringify({ type: "entry", index, payload: "github ".repeat(500) }),
  ).map((frame) => `${frame}\n`);

describe("flushing brotli responses", () => {
  test("cancels the body when the client cancels the compressed response", async () => {
    vi.spyOn(console, "info").mockImplementation(() => undefined);
    const source = writableBody();
    const response = compressStreamingResponse(new Response(source.body), "test.compression");
    source.write(frames(1)[0]!);

    await response.body!.cancel("client went away");

    await vi.waitFor(() => {
      assert.equal(source.cancelled(), "client went away");
    });
    expect(console.info).toHaveBeenCalledWith(
      "test.compression",
      expect.objectContaining({ outcome: "cancelled" }),
    );
  });

  test("reads brotli support from accept-encoding", () => {
    const request = (acceptEncoding: string) =>
      new Request("https://backoffice.test/", { headers: { "accept-encoding": acceptEncoding } });

    assert(acceptsBrotli(request("gzip, deflate, br, zstd")));
    assert(acceptsBrotli(request("br;q=1.0, gzip;q=0.8")));
    assert(!acceptsBrotli(request("gzip, deflate")));
    assert(!acceptsBrotli(new Request("https://backoffice.test/")));
  });
});
