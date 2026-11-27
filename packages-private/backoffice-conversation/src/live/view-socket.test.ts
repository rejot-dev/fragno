// @vitest-environment happy-dom

import { afterEach, assert, test, vi } from "vitest";

import type { ConversationView } from "@earendil-works/pi-durable";
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";

import { usePiAgentViewSocket } from "./view-socket";

/** The sockets the hook opened, by URL, each delivering what the test sends and keeping its own. */
class FakeSocket extends EventTarget {
  static readonly OPEN = 1;
  static opened: FakeSocket[] = [];
  readonly url: string;
  readonly sent: unknown[] = [];
  readyState = 0;

  constructor(url: URL) {
    super();
    this.url = url.pathname;
    FakeSocket.opened.push(this);
  }

  open() {
    this.readyState = FakeSocket.OPEN;
    this.dispatchEvent(new Event("open"));
  }

  deliver(frame: unknown) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(frame) }));
  }

  /** The connection drops, which is worth reconnecting after. */
  drop() {
    this.readyState = 3;
    this.dispatchEvent(new CloseEvent("close", { code: 1006 }));
  }

  send(message: string) {
    this.sent.push(JSON.parse(message));
  }

  close() {}
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  FakeSocket.opened = [];
});

function viewOf(agent: string): ConversationView {
  // Only a doc named after the agent tells the views apart here.
  return { conversation: null, entries: [], docs: { [agent]: {} } } as unknown as ConversationView;
}

test("another agent's socket shows nothing of the agent before it", async () => {
  vi.stubGlobal("WebSocket", FakeSocket);
  const { result, rerender } = renderHook(
    ({ key }: { key: string }) => usePiAgentViewSocket({ key, url: () => `/${key}` }),
    { initialProps: { key: "a" } },
  );
  await waitFor(() => assert.lengthOf(FakeSocket.opened, 1));
  act(() => {
    FakeSocket.opened[0]!.deliver({ type: "view", subagent: null, view: viewOf("a") });
    FakeSocket.opened[0]!.deliver({ type: "subagents", subagents: [], older: null });
  });
  assert.equal(result.current.status, "ready");

  rerender({ key: "b" });
  assert.equal(result.current.status, "connecting");
  await waitFor(() => assert.lengthOf(FakeSocket.opened, 2));
  assert.equal(FakeSocket.opened[1]!.url, "/b");
  act(() => {
    FakeSocket.opened[1]!.deliver({ type: "view", subagent: null, view: viewOf("b") });
    FakeSocket.opened[1]!.deliver({ type: "subagents", subagents: [], older: null });
  });
  const state = result.current;
  assert.deepEqual(state.status === "ready" ? Object.keys(state.view.docs) : null, ["b"]);
});

test("a reconnected socket is asked again only for the subagents it may follow", async () => {
  vi.stubGlobal("WebSocket", FakeSocket);
  const { result } = renderHook(() => usePiAgentViewSocket({ key: "a", url: () => "/a" }));
  await waitFor(() => assert.lengthOf(FakeSocket.opened, 1));
  const first = FakeSocket.opened[0]!;
  act(() => {
    first.open();
    first.deliver({ type: "view", subagent: null, view: viewOf("a") });
    first.deliver({ type: "subagents", subagents: [], older: null });
  });
  // More expanded rows than a socket follows: it declines the last four.
  const requestIds = Array.from({ length: 20 }, (_, index) => `doc-${index + 1}`);
  act(() => {
    for (const requestId of requestIds) {
      result.current.follow(requestId);
    }
  });
  act(() => {
    for (const requestId of requestIds.slice(16)) {
      first.deliver({ type: "unsubscribed", subagent: requestId, message: "Too many." });
    }
    first.drop();
  });

  await waitFor(() => assert.lengthOf(FakeSocket.opened, 2));
  const second = FakeSocket.opened[1]!;
  act(() => {
    second.open();
    second.deliver({ type: "view", subagent: null, view: viewOf("a") });
    second.deliver({ type: "subagents", subagents: [], older: null });
  });
  assert.deepEqual(
    second.sent,
    requestIds.slice(0, 16).map((subagent) => ({ type: "subscribe", subagent })),
  );
  const state = result.current;
  assert(state.status === "ready");
  assert.deepEqual(state.conversations.get("doc-20"), { status: "failed", message: "Too many." });
});
