import { boundOutput } from "@earendil-works/chord/output";

import type { Reson8RealtimeConnector, Reson8RelaySocket } from "@/fragno/reson8-realtime";

const RESON8_REALTIME_URL = "https://api.reson8.dev/v1/speech-to-text/realtime";

/**
 * Reson8's realtime socket under the platform key, opened by the Worker, which then accepts the
 * client's: the key never reaches a browser.
 */
export function createCloudflareReson8Realtime(apiKey: string): Reson8RealtimeConnector {
  return {
    async open(query) {
      const url = new URL(RESON8_REALTIME_URL);
      url.search = query.toString();
      const response = await fetch(url, {
        headers: { upgrade: "websocket", authorization: `ApiKey ${apiKey}` },
      });
      const upstream = response.webSocket;
      if (!upstream) {
        return {
          kind: "refused",
          status: response.status,
          message: (await response.text()) || response.statusText,
        };
      }
      upstream.accept();
      const { 0: client, 1: server } = new WebSocketPair();
      server.accept();
      return {
        kind: "open",
        client: relaySocket(server),
        upstream: relaySocket(upstream),
        response: new Response(null, { status: 101, webSocket: client }),
      };
    },
  };
}

function relaySocket(socket: WebSocket): Reson8RelaySocket {
  // Binary frames would arrive as Blobs under the compatibility date's standard WebSocket, which
  // the relay could neither count nor send on.
  socket.binaryType = "arraybuffer";
  return {
    send: (data) => {
      socket.send(data);
    },
    close: (code, reason) => {
      // The other end may have closed it already, which close() would refuse.
      if (socket.readyState === WebSocket.CLOSING || socket.readyState === WebSocket.CLOSED) {
        return;
      }
      socket.close(code, closeReason(reason));
    },
    onMessage: (listener) => {
      socket.addEventListener("message", (event) => {
        // Text frames arrive as strings, binary frames as ArrayBuffers (see `binaryType`).
        listener(event.data as string | ArrayBuffer);
      });
    },
    onClose: (listener) => {
      socket.addEventListener("close", (event) => {
        listener(event.code, event.reason);
      });
      socket.addEventListener("error", () => {
        listener(1011, "The socket failed.");
      });
    },
  };
}

// close() throws on a reason over 123 UTF-8 bytes, which would leave the socket open.
function closeReason(reason: string) {
  const bounded = boundOutput(reason, { maxBytes: 120, maxLines: 1, retain: "head" });
  return bounded.droppedBytes === 0 ? reason : `${bounded.text.trimEnd()}…`;
}
