import { beforeEach, describe, expect, test, vi } from "vitest";

const {
  authorizeContextMock,
  requireBackofficeMeMock,
  uploadFetchMock,
  getUploadDurableObjectMock,
} = vi.hoisted(() => ({
  authorizeContextMock: vi.fn(),
  requireBackofficeMeMock: vi.fn(),
  uploadFetchMock: vi.fn(),
  getUploadDurableObjectMock: vi.fn(),
}));

vi.mock("@/fragno/auth/auth-server", () => ({
  requireBackofficeMe: requireBackofficeMeMock,
}));

vi.mock("@/fragno/auth/backoffice-principal.server", () => ({
  authorizeBackofficeContextThroughMembership: authorizeContextMock,
}));

vi.mock("@/worker-runtime/durable-objects", () => ({
  getUploadDurableObject: getUploadDurableObjectMock,
}));

import { loader } from "./upload";

const context = {} as never;

beforeEach(() => {
  authorizeContextMock.mockReset();
  requireBackofficeMeMock.mockReset();
  uploadFetchMock.mockReset();
  getUploadDurableObjectMock.mockReset();
  authorizeContextMock.mockResolvedValue({ ok: true });
  requireBackofficeMeMock.mockResolvedValue({
    organizations: [
      { organization: { id: "org-1", slug: "acme", jurisdiction: null } },
      { organization: { id: "org-2", slug: "other", jurisdiction: null } },
    ],
  });
  uploadFetchMock.mockResolvedValue(new Response("ok"));
  getUploadDurableObjectMock.mockReturnValue({ http: { fetch: uploadFetchMock } });
});

describe("Upload API proxy", () => {
  test("does not reach the Durable Object when authorization fails", async () => {
    const authorizationError = new Response("Not Found", { status: 404 });
    authorizeContextMock.mockResolvedValue({ ok: false, response: authorizationError });
    const request = new Request("https://example.test/api/upload/other/_internal/outbox");

    expect(await loader({ request, context, params: { orgSlug: "other" } } as never)).toBe(
      authorizationError,
    );

    expect(getUploadDurableObjectMock).not.toHaveBeenCalled();
    expect(uploadFetchMock).not.toHaveBeenCalled();
  });
});
