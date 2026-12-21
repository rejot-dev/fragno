import { applyImmutable, type Op } from "@earendil-works/chord/delta";
import type { PiAgentWatchFrame } from "@leyway/api/v0/pi";
import { useEffect, useState } from "react";

import type { ConversationView } from "@earendil-works/pi-durable";

import { assistantWatchUrl } from "./assistant";
import type { Session } from "./session";

const initialReconnectDelayMs = 250;
const maxReconnectDelayMs = 5_000;

/** React Native's WebSocket takes headers as a third argument, which the DOM's type leaves out. */
const ReactNativeWebSocket = WebSocket as unknown as new (
  url: string,
  protocols: null,
  options: { headers: Record<string, string> },
) => WebSocket;

/**
 * The assistant's conversation as it happens, from the socket the web chat follows too: its newest
 * entries, the reply being written, and the tools being run. The socket sends the whole view once
 * and then only what changes. Null until the first view arrives; a dropped socket keeps the last
 * view and reconnects, a little later each time it fails.
 */
export function useAssistantView(session: Session): ConversationView | null {
  const [view, setView] = useState<ConversationView | null>(null);

  useEffect(() => {
    let stopped = false;
    let socket: WebSocket | null = null;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let delayMs = initialReconnectDelayMs;

    function reconnect() {
      if (stopped) {
        return;
      }
      timer = setTimeout(() => void connect(), delayMs);
      delayMs = Math.min(delayMs * 2, maxReconnectDelayMs);
    }

    async function connect() {
      let accessToken: string;
      try {
        // Asked for anew for each connection, as the credential is renewed while the app runs.
        accessToken = await session.accessToken();
      } catch {
        reconnect();
        return;
      }
      if (stopped) {
        return;
      }
      // React Native's WebSocket sends headers, so the bearer credential needs no ticket.
      const connection = new ReactNativeWebSocket(assistantWatchUrl(session), null, {
        headers: { authorization: `Bearer ${accessToken}` },
      });
      socket = connection;
      let current: ConversationView | undefined;
      connection.onmessage = (event: MessageEvent) => {
        const frame = JSON.parse(String(event.data)) as PiAgentWatchFrame<ConversationView, Op>;
        // Frames about the queue and subagents, and subagents' own conversations, are not shown.
        if ((frame.type !== "view" && frame.type !== "ops") || frame.subagent !== null) {
          return;
        }
        if (frame.type === "view") {
          delayMs = initialReconnectDelayMs;
          current = frame.view;
        } else {
          current = applyImmutable<ConversationView>(current, frame.ops);
        }
        setView(current);
      };
      connection.onclose = reconnect;
    }

    void connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      socket?.close();
    };
  }, [session]);

  return view;
}
