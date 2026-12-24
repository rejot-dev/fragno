import { assert, describe, test } from "vitest";

import { forwardRequestOwnedResponse } from "./request-owned-response";

describe("request-owned response forwarding", () => {
  test("returns a response it already forwarded unchanged", () => {
    const request = new Request("https://backoffice.example/api/stream");
    const forwarded = forwardRequestOwnedResponse(
      request,
      new Response(new ReadableStream<Uint8Array>()),
    );

    assert.strictEqual(forwardRequestOwnedResponse(request, forwarded), forwarded);
  });

  test("returns responses without bodies unchanged", () => {
    const request = new Request("https://backoffice.example/api/empty");
    const response = new Response(null, { status: 204 });

    assert.strictEqual(forwardRequestOwnedResponse(request, response), response);
  });
});
