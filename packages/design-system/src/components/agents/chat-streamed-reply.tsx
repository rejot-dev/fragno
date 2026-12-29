import { useEffect, useEffectEvent, useState } from "react";

import type { AssistantTint } from "../brand/assistant-face";
import { ChatAssistantMessage } from "./chat-message";

// A word arrives every tick, as a model's do, once the assistant has thought for a few ticks.
const WORD_MS = 35;
const THINKING_TICKS = 20;

/**
 * A reply the assistant gives from a script rather than a model, such as a guide's, written out as
 * the model's replies stream in: its face thinks, then its words arrive. While not `streaming` it
 * shows whole. `onProgress` follows every word, so a thread can keep the newest in view, and
 * `onStreamed` the last.
 */
export function ChatStreamedReply({
  tint,
  paragraphs,
  streaming,
  onProgress,
  onStreamed,
}: {
  tint: AssistantTint;
  paragraphs: readonly string[];
  streaming: boolean;
  onProgress: () => void;
  onStreamed: () => void;
}) {
  const words = paragraphs.map((paragraph) => paragraph.split(" "));
  const total = words.reduce((sum, paragraph) => sum + paragraph.length, 0);
  const [shown, setShown] = useState(streaming ? 0 : total);
  // Effect events, so a caller's new callbacks never start the reply over.
  const progressed = useEffectEvent(onProgress);
  const streamed = useEffectEvent(onStreamed);

  useEffect(() => {
    if (!streaming) {
      return undefined;
    }
    let ticks = 0;
    const interval = setInterval(() => {
      ticks += 1;
      const count = ticks - THINKING_TICKS;
      if (count <= 0) {
        return;
      }
      setShown(count);
      progressed();
      if (count >= total) {
        clearInterval(interval);
        streamed();
      }
    }, WORD_MS);
    return () => {
      clearInterval(interval);
    };
  }, [streaming, total]);

  let remaining = shown;
  return (
    <ChatAssistantMessage
      tint={tint}
      running={shown < total}
      author={{ name: "Assistant", time: null }}
      footer={null}
    >
      {words.map((paragraph) => {
        const visible = paragraph.slice(0, Math.max(0, remaining));
        remaining -= paragraph.length;
        // A reply's paragraphs never repeat, so each one's text names it.
        return visible.length === 0 ? null : <p key={paragraph.join(" ")}>{visible.join(" ")}</p>;
      })}
    </ChatAssistantMessage>
  );
}
