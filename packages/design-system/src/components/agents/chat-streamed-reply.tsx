import { useEffect, useRef, useState } from "react";

import type { AssistantTint } from "../brand/assistant-face";
import { ChatAssistantMessage } from "./chat-message";

// A pause while the assistant thinks, then its words one after another, as a model's come in.
const THINKING_MS = 700;
const WORD_MS = 35;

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
  // Read when the words arrive, so a caller's new callbacks never start the reply over.
  const callbacks = useRef({ onProgress, onStreamed });
  callbacks.current = { onProgress, onStreamed };

  useEffect(() => {
    if (!streaming) {
      return undefined;
    }
    let count = 0;
    let interval: ReturnType<typeof setInterval> | undefined;
    const thinking = setTimeout(() => {
      interval = setInterval(() => {
        count += 1;
        setShown(count);
        callbacks.current.onProgress();
        if (count >= total) {
          clearInterval(interval);
          callbacks.current.onStreamed();
        }
      }, WORD_MS);
    }, THINKING_MS);
    return () => {
      clearTimeout(thinking);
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
      {words.map((paragraph, index) => {
        const visible = paragraph.slice(0, Math.max(0, remaining));
        remaining -= paragraph.length;
        return visible.length === 0 ? null : <p key={index}>{visible.join(" ")}</p>;
      })}
    </ChatAssistantMessage>
  );
}
