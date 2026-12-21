import { backofficeScopePathSegment } from "@leyway/api/v0/shared/scope";
import { requestRecordingPermissionsAsync, setAudioModeAsync, useAudioStream } from "expo-audio";
import * as SecureStore from "expo-secure-store";
import * as Speech from "expo-speech";
import { useCallback, useRef, useState } from "react";
import { z } from "zod";

import type { Session } from "./session";

/**
 * Speech recognition is Leyway's own: the microphone's PCM streams to the API's
 * `reson8.realtime.stream`, which transcribes it with Reson8 and bills the audio to the person's
 * own scope, as dictation does in the web app.
 */

// Reson8 transcribes speech at 16 kHz; the hardware may deliver another rate, which the stream names.
const requestedSampleRate = 16_000;
const flushTimeoutMs = 8_000;

const transcriptSchema = z.object({
  type: z.literal("transcript"),
  text: z.string(),
  is_final: z.boolean().optional(),
});

/** React Native's WebSocket takes headers as a third argument, which the DOM's type leaves out. */
const ReactNativeWebSocket = WebSocket as unknown as new (
  url: string,
  protocols: null,
  options: { headers: Record<string, string> },
) => WebSocket;

export type DictationState = "idle" | "listening" | "finishing";

type LiveDictation = {
  socket: WebSocket;
  opened: Promise<void>;
  flushed: Promise<void>;
  confirmFlush: () => void;
  finals: string[];
  interim: string;
  // Audio captured before the socket opened, sent once it does.
  queued: ArrayBuffer[];
  stopping: boolean;
};

/**
 * Dictation into the composer. `onTranscript` receives everything heard so far, the words still
 * being recognized included, each time it changes; the last call, after `stop`, holds only
 * settled words.
 */
export function useDictation({
  session,
  onTranscript,
  onError,
}: {
  session: Session;
  onTranscript: (transcript: string) => void;
  onError: (error: unknown) => void;
}): {
  state: DictationState;
  start: () => Promise<void>;
  /** Stops listening and returns the settled words, which `onTranscript` also receives. */
  stop: () => Promise<string>;
} {
  const [state, setState] = useState<DictationState>("idle");
  const live = useRef<LiveDictation | null>(null);
  // A start still waiting on the microphone's permission, the audio session, or a credential; a
  // stop meanwhile cancels it, so the microphone does not open after the person stopped it.
  const starting = useRef<{ cancelled: boolean } | null>(null);

  const { stream } = useAudioStream({
    sampleRate: requestedSampleRate,
    channels: 1,
    encoding: "int16",
    onBuffer: (buffer) => {
      const current = live.current;
      if (current === null || current.stopping) {
        return;
      }
      if (current.socket.readyState === WebSocket.OPEN) {
        current.socket.send(buffer.data);
      } else {
        current.queued.push(buffer.data);
      }
    },
  });

  const end = useCallback(
    (current: LiveDictation) => {
      if (live.current !== current) {
        return;
      }
      live.current = null;
      stream.stop();
      current.socket.close();
      setState("idle");
      leaveRecordingSession();
    },
    [stream],
  );

  const start = useCallback(async () => {
    if (live.current !== null || starting.current !== null) {
      return;
    }
    const attempt = { cancelled: false };
    starting.current = attempt;
    let accessToken: string;
    try {
      void Speech.stop();
      const permission = await requestRecordingPermissionsAsync();
      if (!permission.granted) {
        throw new Error("Voice needs microphone access. Allow it for Leyway in Settings.");
      }
      if (attempt.cancelled) {
        return;
      }
      await setAudioModeAsync({ allowsRecording: true, playsInSilentMode: true });
      accessToken = await session.accessToken();
      if (attempt.cancelled) {
        leaveRecordingSession();
        return;
      }
      await stream.start();
      if (attempt.cancelled) {
        stream.stop();
        leaveRecordingSession();
        return;
      }
    } finally {
      starting.current = null;
    }

    const url = new URL(
      `/api/v0/scopes/${backofficeScopePathSegment(session.scope)}/reson8.realtime.stream`,
      session.baseUrl,
    );
    url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
    url.search = new URLSearchParams({
      encoding: "pcm_s16le",
      sample_rate: String(stream.sampleRate),
      channels: String(stream.channels),
      include_interim: "true",
    }).toString();
    // React Native's WebSocket sends headers, so the bearer credential needs no ticket.
    const socket = new ReactNativeWebSocket(url.toString(), null, {
      headers: { authorization: `Bearer ${accessToken}` },
    });
    socket.binaryType = "arraybuffer";

    let confirmFlush = () => {};
    const flushed = new Promise<void>((resolve) => {
      confirmFlush = resolve;
    });
    const current: LiveDictation = {
      socket,
      opened: new Promise((resolve, reject) => {
        socket.onopen = () => {
          for (const data of current.queued) {
            socket.send(data);
          }
          current.queued = [];
          resolve();
        };
        socket.onerror = () => {
          reject(new Error("Voice could not reach Leyway."));
        };
      }),
      flushed,
      confirmFlush,
      finals: [],
      interim: "",
      queued: [],
      stopping: false,
    };
    // A failure to open surfaces through `onclose` too; `opened` only gates `stop`.
    current.opened.catch(() => {});
    socket.onmessage = (event: MessageEvent) => {
      if (typeof event.data !== "string") {
        return;
      }
      const message: unknown = JSON.parse(event.data);
      const type = z.object({ type: z.string() }).safeParse(message);
      if (type.success && type.data.type === "flush_confirmation") {
        current.confirmFlush();
        return;
      }
      const transcript = transcriptSchema.safeParse(message);
      if (!transcript.success) {
        return;
      }
      if (transcript.data.is_final === false) {
        current.interim = transcript.data.text;
      } else {
        current.finals.push(transcript.data.text);
        current.interim = "";
      }
      onTranscript(joinSpeech([...current.finals, current.interim]));
    };
    socket.onclose = (event: CloseEvent) => {
      if (!current.stopping) {
        onError(
          new Error(
            // A refused handshake reaches a WebSocket as its status alone, without the API's
            // message. 422 is the API's `operation_failed`, which here is Reson8 refusing the
            // stream, most often because it is rate limited.
            /\b422\b/.test(event.reason)
              ? "Speech recognition refused to start; it may be rate limited. Try again in a moment."
              : event.reason || "Voice stopped unexpectedly.",
          ),
        );
      }
      end(current);
    };

    live.current = current;
    setState("listening");
  }, [session, stream, onTranscript, onError, end]);

  const stop = useCallback(async () => {
    const current = live.current;
    if (current === null || current.stopping) {
      if (starting.current !== null) {
        starting.current.cancelled = true;
      }
      return "";
    }
    current.stopping = true;
    setState("finishing");
    stream.stop();
    try {
      await current.opened;
      // Reson8 settles the words it still holds once asked to flush, and confirms when done.
      current.socket.send(JSON.stringify({ type: "flush_request", id: "stop" }));
      await Promise.race([
        current.flushed,
        new Promise((resolve) => {
          setTimeout(resolve, flushTimeoutMs);
        }),
      ]);
    } catch (error) {
      onError(error);
    } finally {
      end(current);
    }
    const settled = joinSpeech(current.finals);
    onTranscript(settled);
    return settled;
  }, [stream, onTranscript, onError, end]);

  return { state, start, stop };
}

/** Out of the recording session, so replies play from the speaker, not the earpiece. */
function leaveRecordingSession(): void {
  void setAudioModeAsync({ allowsRecording: false, playsInSilentMode: true });
}

/**
 * Reads an answer aloud, without the markdown that would be spoken as symbols. `onFinished` runs
 * once it was read to the end or could not be; not when `stopSpeaking` cut it short.
 */
export async function speakReply(
  text: string,
  readIn: SpeechLanguage,
  onFinished: () => void,
): Promise<void> {
  await Speech.stop();
  // Plays even with the ringer silenced, as the person asked to hear it.
  await setAudioModeAsync({ playsInSilentMode: true });
  const spoken = text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`#>]+/g, "");
  // The phone reads in its own language unless told otherwise, so a Dutch answer read with an
  // English voice comes out unintelligible.
  const language = speechLanguages[readIn === "auto" ? answerLanguage(spoken) : readIn];
  const voice = bestVoice(await installedVoices(), language);
  Speech.speak(spoken, {
    language: voice?.language ?? language.tag,
    voice: voice?.identifier,
    onDone: onFinished,
    onError: onFinished,
  });
}

type AnswerLanguage = "nl" | "en";

/** The language answers are read aloud in: detected from each answer, or always one. */
export type SpeechLanguage = "auto" | AnswerLanguage;

const speechLanguageKey = "leyway.speech-language";

/** The language the person chose last on this phone; automatic until they choose. */
export async function readSpeechLanguage(): Promise<SpeechLanguage> {
  const stored = await SecureStore.getItemAsync(speechLanguageKey);
  return stored === "nl" || stored === "en" ? stored : "auto";
}

export async function storeSpeechLanguage(language: SpeechLanguage): Promise<void> {
  await SecureStore.setItemAsync(speechLanguageKey, language);
}

const speechLanguages: Record<AnswerLanguage, { prefix: string; tag: string }> = {
  nl: { prefix: "nl", tag: "nl-NL" },
  en: { prefix: "en", tag: "en-US" },
};

// Words common in one language and rare in the other; "is", shared by both, is left out.
const dutchWords = new Set(
  "de het een en van ik je jij u uw niet dat die dit deze op te voor met zijn er maar ook wat als naar kan wordt bij om nog heb hebt geen wij we ze hier moet zou al dan of over uit wel nu mijn jouw onze heeft".split(
    " ",
  ),
);
const englishWords = new Set(
  "the a an and of i you your not that this these on to for with are it but also what if can be have has will there from at by or my we they here would should was were do does just".split(
    " ",
  ),
);

// A short answer, such as "Klaar!", has no telling words; it is in the conversation's language,
// which the last answer that had some showed.
let conversationLanguage: AnswerLanguage = "en";

/** Dutch or English, by which language's common words the answer uses more. */
function answerLanguage(text: string): AnswerLanguage {
  let dutch = 0;
  let english = 0;
  for (const word of text.toLowerCase().match(/\p{L}+/gu) ?? []) {
    if (dutchWords.has(word)) {
      dutch += 1;
    }
    if (englishWords.has(word)) {
      english += 1;
    }
  }
  if (dutch !== english) {
    conversationLanguage = dutch > english ? "nl" : "en";
  }
  return conversationLanguage;
}

// The installed voices do not change while the app runs, so they are read once.
let voicesRead: Promise<Speech.Voice[]> | null = null;
function installedVoices(): Promise<Speech.Voice[]> {
  voicesRead ??= Speech.getAvailableVoicesAsync().catch(() => []);
  return voicesRead;
}

/**
 * The best installed voice for a language: Enhanced over default quality, then the language's main
 * region (nl-NL over nl-BE). Null when none is installed, and the phone picks one for the tag.
 */
function bestVoice(
  voices: Speech.Voice[],
  language: { prefix: string; tag: string },
): Speech.Voice | null {
  const matching = voices.filter(
    (voice) => voice.language.toLowerCase().split(/[-_]/)[0] === language.prefix,
  );
  const score = (voice: Speech.Voice) =>
    (voice.quality === Speech.VoiceQuality.Enhanced ? 2 : 0) +
    (voice.language.replace("_", "-") === language.tag ? 1 : 0);
  return matching.sort((left, right) => score(right) - score(left))[0] ?? null;
}

export function stopSpeaking(): void {
  void Speech.stop();
}

/** Joins speech heard in parts with single spaces. */
export function joinSpeech(parts: string[]): string {
  return parts
    .map((part) => part.trim())
    .filter((part) => part.length > 0)
    .join(" ");
}
