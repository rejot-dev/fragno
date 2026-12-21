import { PlusJakartaSans_400Regular } from "@expo-google-fonts/plus-jakarta-sans/400Regular";
import { PlusJakartaSans_500Medium } from "@expo-google-fonts/plus-jakarta-sans/500Medium";
import { PlusJakartaSans_600SemiBold } from "@expo-google-fonts/plus-jakarta-sans/600SemiBold";
import { codemodeRunKey } from "@leyway/api/v0/pi-conversation/codemode-result";
import { PI_AGENT_MAX_ATTACHMENTS } from "@leyway/api/v0/pi-conversation/prompt-attachments";
import { backofficeUserIdCodec, encodeBackofficeScopeForPath } from "@leyway/api/v0/shared/scope";
import { useFonts } from "expo-font";
import { StatusBar } from "expo-status-bar";
import * as WebBrowser from "expo-web-browser";
import { useCallback, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  ActionSheetIOS,
  Alert,
  type FlatList,
  Image,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import {
  KeyboardAvoidingView,
  KeyboardProvider,
  useKeyboardState,
} from "react-native-keyboard-controller";
import Reanimated, { useAnimatedRef, useScrollOffset } from "react-native-reanimated";
import { SafeAreaProvider, SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Defs, LinearGradient, Path, Rect, Stop } from "react-native-svg";

import type { EntryRecord } from "@earendil-works/pi-durable";

import { ActivityCard, WorkSummary } from "./activity";
import { AgentFace } from "./agent-face";
import {
  type AssistantPart,
  type ChatItem,
  conversationItems,
  liveTurn,
  mergeEntries,
  readHistory,
  type UserPhoto,
  submitPrompt,
  waitForPrompt,
} from "./assistant";
import { Button, FoldScrollContext, InlineAlert, Spinner, WorkingIndicator } from "./controls";
import { GeneratedUi, InterfaceUnavailable } from "./generated-ui";
import { Icon } from "./icon";
import { LeywayLockup } from "./leyway-lockup";
import { useAssistantView } from "./live";
import { fillsColumn, MarkdownText, WorkspaceFilesContext } from "./markdown";
import { choosePhotos, type Photo, readWorkspaceImage, takePhoto } from "./photos";
import { restoreSession, type Session, SignedOutError, startSignIn } from "./session";
import { SettingsButton, SettingsSheet } from "./settings";
import { colors, fonts, space, surfaces } from "./theme";
import {
  joinSpeech,
  readSpeechLanguage,
  speakReply,
  type SpeechLanguage,
  stopSpeaking,
  storeSpeechLanguage,
  useDictation,
} from "./voice";
import { WorkflowRunCard } from "./workflow-run";

// When a turn began, beside its author, as the web chat shows it.
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

const defaultServerUrl = "https://app.leyway.com";
// How long a pause after speech in talk mode is before what was heard is sent.
const talkModeSilenceMs = 2_000;
// How far below the status bar the chat takes to fade out.
const topFadeHeight = space.s400;

type AppState =
  | { kind: "restoring" }
  | { kind: "signedOut" }
  | { kind: "signedIn"; session: Session };

export function App() {
  const [state, setState] = useState<AppState>({ kind: "restoring" });
  // A font that fails to load leaves the system's in its place, which beats never starting.
  const [fontsLoaded, fontError] = useFonts({
    [fonts.regular]: PlusJakartaSans_400Regular,
    [fonts.medium]: PlusJakartaSans_500Medium,
    [fonts.semibold]: PlusJakartaSans_600SemiBold,
  });
  const fontsSettled = fontsLoaded || fontError !== null;

  useEffect(() => {
    restoreSession().then(
      (session) => {
        setState(session ? { kind: "signedIn", session } : { kind: "signedOut" });
      },
      () => {
        setState({ kind: "signedOut" });
      },
    );
  }, []);

  const signOut = useCallback(async (session: Session) => {
    await session.signOut();
    setState({ kind: "signedOut" });
  }, []);

  return (
    <KeyboardProvider>
      <SafeAreaProvider>
        <StatusBar style="dark" />
        {/* The chat runs on under the status bar and fades out there; other screens stay below it. */}
        <SafeAreaView
          style={styles.screen}
          edges={
            state.kind === "signedIn" && fontsSettled
              ? ["left", "right", "bottom"]
              : ["top", "left", "right", "bottom"]
          }
        >
          {state.kind === "restoring" || !fontsSettled ? (
            <View style={styles.centered}>
              <Spinner />
            </View>
          ) : state.kind === "signedOut" ? (
            <SignInScreen
              onSignedIn={(session) => {
                setState({ kind: "signedIn", session });
              }}
            />
          ) : (
            <ChatScreen
              session={state.session}
              onSignOut={() => {
                void signOut(state.session);
              }}
            />
          )}
        </SafeAreaView>
      </SafeAreaProvider>
    </KeyboardProvider>
  );
}

type SignInState =
  | { kind: "idle"; error: string | null }
  | { kind: "starting" }
  | { kind: "waiting"; userCode: string; verificationUrl: string };

function SignInScreen({ onSignedIn }: { onSignedIn: (session: Session) => void }) {
  const [serverUrl, setServerUrl] = useState(defaultServerUrl);
  const [state, setState] = useState<SignInState>({ kind: "idle", error: null });
  const abort = useRef<AbortController | null>(null);

  useEffect(() => () => abort.current?.abort(), []);

  async function signIn() {
    abort.current?.abort();
    const controller = new AbortController();
    abort.current = controller;
    setState({ kind: "starting" });
    try {
      const pending = await startSignIn(serverUrl, controller.signal);
      setState({
        kind: "waiting",
        userCode: pending.userCode,
        verificationUrl: pending.verificationUrl,
      });
      void WebBrowser.openBrowserAsync(pending.verificationUrl);
      const session = await pending.approved;
      // The person may have closed the browser after approving, leaving none to dismiss.
      WebBrowser.dismissBrowser().catch(() => {});
      onSignedIn(session);
    } catch (error) {
      if (controller.signal.aborted) {
        return;
      }
      setState({ kind: "idle", error: errorMessage(error) });
    }
  }

  function cancel() {
    abort.current?.abort();
    setState({ kind: "idle", error: null });
  }

  return (
    <View style={styles.signIn}>
      <LeywayLockup height={32} />

      {state.kind === "waiting" ? (
        <View style={styles.task}>
          <View style={styles.taskHeader}>
            <Text style={styles.title}>Confirm in your browser</Text>
            <Text style={styles.description}>
              Check that the code there matches this one, then approve the sign-in.
            </Text>
          </View>
          <View style={styles.code}>
            <Text style={styles.caption}>Code</Text>
            <Text selectable style={styles.userCode}>
              {state.userCode}
            </Text>
          </View>
          <WorkingIndicator label="Waiting for approval…" />
          <Button
            label="Open browser again"
            variant="accent"
            busy={false}
            disabled={false}
            onPress={() => void WebBrowser.openBrowserAsync(state.verificationUrl)}
          />
          <Button label="Cancel" variant="ghost" busy={false} disabled={false} onPress={cancel} />
        </View>
      ) : (
        <View style={styles.task}>
          <View style={styles.taskHeader}>
            <Text style={styles.title}>Sign in</Text>
            <Text style={styles.description}>Sign in to talk to your assistant.</Text>
          </View>
          <View style={styles.field}>
            <Text style={styles.label}>Server</Text>
            <TextInput
              style={[styles.input, state.kind === "starting" && styles.dimmed]}
              value={serverUrl}
              onChangeText={setServerUrl}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              editable={state.kind === "idle"}
            />
          </View>
          {state.kind === "idle" && state.error !== null ? (
            <InlineAlert>{state.error}</InlineAlert>
          ) : null}
          <Button
            label="Sign in"
            variant="accent"
            busy={state.kind === "starting"}
            disabled={false}
            onPress={() => void signIn()}
          />
        </View>
      )}
    </View>
  );
}

function ChatScreen({ session, onSignOut }: { session: Session; onSignOut: () => void }) {
  // The conversation's entries as last read, which the live view's newer ones are added to.
  const [history, setHistory] = useState<EntryRecord[] | null>(null);
  const view = useAssistantView(session);
  const messages = useMemo(
    () => (history === null ? null : conversationItems(mergeEntries(history, view?.entries ?? []))),
    [history, view?.entries],
  );
  const [draft, setDraft] = useState("");
  // The prompt waiting for its answer, shown until the conversation holds it.
  const [pending, setPending] = useState<{
    text: string;
    photos: Photo[];
    /** The newest message when this one was sent; null when it is the conversation's first. */
    after: string | null;
  } | null>(null);
  // What was said in talk mode while the assistant worked, sent to steer its turn; shown until the
  // conversation holds it. Cleared with each new message.
  const [steers, setSteers] = useState<string[]>([]);
  // Each steer settles when the turn it joined, or the one it waited for, ends.
  const steering = useRef<Promise<void>[]>([]);
  // The photos the next message carries, which upload when it is sent.
  const [photos, setPhotos] = useState<Photo[]>([]);
  // For a message that outlives the render that sent it, which sends the photos added meanwhile.
  const photosRef = useRef(photos);
  useEffect(() => {
    photosRef.current = photos;
  }, [photos]);
  const [error, setError] = useState<string | null>(null);
  // The composer floats over the messages, so the list keeps its height clear below the newest.
  const [composerHeight, setComposerHeight] = useState(0);
  // The chat runs under the status bar, so the list and the settings button keep clear of it.
  const { top: statusBarHeight, bottom: homeIndicatorHeight } = useSafeAreaInsets();
  const keyboardVisible = useKeyboardState((state) => state.isVisible);
  // Folds in the list, such as a turn's tools, scroll it as they open, to open downward.
  const list = useAnimatedRef<FlatList<ChatItem>>();
  const listOffset = useScrollOffset(list);
  const { height: windowHeight } = useWindowDimensions();
  const foldScroller = useMemo(
    () => ({
      list,
      offset: listOffset,
      // The composer floats over the list's end, above the home indicator.
      visibleBottom: windowHeight - homeIndicatorHeight - composerHeight,
    }),
    [list, listOffset, windowHeight, homeIndicatorHeight, composerHeight],
  );

  // What the microphone does: with the setting on, it starts talk mode rather than dictating into
  // the composer. The setting alone starts nothing. On unless the person turns it off.
  const [talkModeSetting, setTalkModeSetting] = useState(true);
  const [speechLanguage, setSpeechLanguage] = useState<SpeechLanguage>("auto");
  useEffect(() => {
    readSpeechLanguage().then(setSpeechLanguage, () => {});
  }, []);
  // Talk mode, while it runs: listen, send after a pause, read the answer aloud, and listen again.
  // The ref is for callbacks that outlive the render that made them, such as speech finishing.
  const [talkMode, setTalkMode] = useState(false);
  const talkModeRef = useRef(false);

  const handleError = useCallback(
    (cause: unknown) => {
      // A failure ends talk mode, rather than listening on to a conversation that broke.
      talkModeRef.current = false;
      setTalkMode(false);
      if (cause instanceof SignedOutError) {
        onSignOut();
        return;
      }
      setError(errorMessage(cause));
    },
    [onSignOut],
  );

  const files = useMemo(
    () => ({
      url: (path: string) => filesExplorerUrl(session, path),
      readImage: (path: string) => readWorkspaceImage(session, path),
    }),
    [session],
  );

  const reload = useCallback(async () => {
    const entries = await readHistory(session);
    setHistory(entries);
    return conversationItems(entries);
  }, [session]);

  useEffect(() => {
    reload().catch(handleError);
  }, [reload, handleError]);

  const [settingsOpen, setSettingsOpen] = useState(false);
  useEffect(() => stopSpeaking, []);

  // What was typed before dictation began; what is heard is added after it.
  const draftBeforeDictation = useRef("");
  const onTranscript = useCallback((transcript: string) => {
    setDraft(joinSpeech([draftBeforeDictation.current, transcript]));
  }, []);
  const dictation = useDictation({ session, onTranscript, onError: handleError });

  async function listen(before: string) {
    setError(null);
    draftBeforeDictation.current = before;
    try {
      await dictation.start();
    } catch (cause) {
      handleError(cause);
    }
  }

  async function toggleDictation() {
    if (talkMode) {
      await stopTalking();
      return;
    }
    if (dictation.state !== "idle") {
      await dictation.stop();
      return;
    }
    if (talkModeSetting) {
      await startTalking();
      return;
    }
    await listen(draft);
  }

  async function startTalking() {
    talkModeRef.current = true;
    setTalkMode(true);
    stopSpeaking();
    if (dictation.state === "idle") {
      await listen(draft);
    }
  }

  /** Ends talk mode; what was heard but not sent stays in the composer. */
  async function stopTalking() {
    talkModeRef.current = false;
    setTalkMode(false);
    stopSpeaking();
    await dictation.stop();
  }

  // In talk mode, a pause after speech sends what was heard. Each change to the draft is new
  // speech, which restarts the pause.
  const heardSomething = draft.trim() !== draftBeforeDictation.current.trim();
  const finishTurn = useEffectEvent(async () => {
    if (pending !== null) {
      // Registered before anything waits, so the message under way waits for this steer too.
      steering.current.push(steer(photos));
      return;
    }
    const heard = await dictation.stop();
    if (!talkModeRef.current) {
      return;
    }
    const content = joinSpeech([draftBeforeDictation.current, heard]);
    if (content.length === 0) {
      await listen("");
      return;
    }
    await ask(content, photos);
  });

  /** Sends what was heard while the assistant works into its turn, and listens on. */
  async function steer(carried: Photo[]) {
    let content = "";
    let accepted = false;
    try {
      const heard = await dictation.stop();
      content = joinSpeech([draftBeforeDictation.current, heard]);
      if (talkModeRef.current) {
        void listen("");
      }
      if (content.length === 0) {
        return;
      }
      setPhotos((current) => current.filter((photo) => !carried.includes(photo)));
      setSteers((current) => [...current, content]);
      const requestId = await submitPrompt(session, content, carried, "steer");
      accepted = true;
      await waitForPrompt(session, requestId);
    } catch (cause) {
      if (!accepted) {
        giveBack(content, carried);
      }
      handleError(cause);
    }
  }

  /** Puts a message that could not be sent back in the composer, to send again. */
  function giveBack(text: string, carried: Photo[]) {
    setDraft((current) => joinSpeech([text, current]));
    setPhotos((current) => [...carried, ...current].slice(0, PI_AGENT_MAX_ATTACHMENTS));
  }
  useEffect(() => {
    if (!talkMode || dictation.state !== "listening" || !heardSomething) {
      return undefined;
    }
    const timer = setTimeout(() => {
      void finishTurn();
    }, talkModeSilenceMs);
    return () => {
      clearTimeout(timer);
    };
  }, [draft, talkMode, dictation.state, heardSomething]);

  async function ask(text: string, carried: Photo[]) {
    stopSpeaking();
    setDraft("");
    // Photos added while it was getting ready to send stay for the next message.
    setPhotos((current) => current.filter((photo) => !carried.includes(photo)));
    setError(null);
    setPending({ text, photos: carried, after: messages?.at(-1)?.id ?? null });
    setSteers([]);
    steering.current = [];
    let accepted = false;
    try {
      const requestId = await submitPrompt(session, text, carried, "followUp");
      accepted = true;
      // In talk mode it listens while the assistant works, so what is said then steers the turn.
      if (talkModeRef.current) {
        void listen("");
      }
      await waitForPrompt(session, requestId);
      // A steer that came too late for the turn waits for one of its own, which answers last.
      while (steering.current.length > 0) {
        const settling = steering.current;
        steering.current = [];
        await Promise.all(settling);
      }
      // Stops listening before the answer is read, so the microphone does not hear it.
      const unsent = talkModeRef.current
        ? joinSpeech([draftBeforeDictation.current, await dictation.stop()])
        : "";
      const conversation = await reload();
      if (unsent.length > 0) {
        // The person spoke on past the answer, so what they said is next, not reading it out.
        await ask(unsent, photosRef.current);
        return;
      }
      const answer = conversation.at(-1);
      const listenAgain = () => {
        if (talkModeRef.current) {
          void listen("");
        }
      };
      if (talkModeRef.current && answer?.kind === "assistant") {
        // What it said; what its programs showed is for reading.
        await speakReply(
          answer.parts.flatMap((part) => (part.kind === "text" ? [part.text] : [])).join("\n\n"),
          speechLanguage,
          listenAgain,
        );
      } else {
        listenAgain();
      }
    } catch (cause) {
      if (!accepted) {
        giveBack(text, carried);
      }
      handleError(cause);
    } finally {
      setPending(null);
    }
  }

  async function send() {
    const text = draft.trim();
    // A message may be photos alone.
    if (
      (text.length === 0 && photos.length === 0) ||
      pending !== null ||
      dictation.state !== "idle"
    ) {
      return;
    }
    await ask(text, photos);
  }

  async function addPhotos(pick: () => Promise<Photo[]>) {
    setError(null);
    try {
      const picked = await pick();
      setPhotos((current) => [...current, ...picked].slice(0, PI_AGENT_MAX_ATTACHMENTS));
    } catch (cause) {
      setError(errorMessage(cause));
    }
  }

  /** Asks where the photo comes from, in the system's own menu. */
  function choosePhotoSource() {
    const take = () => void addPhotos(takePhoto);
    const choose = () =>
      void addPhotos(() => choosePhotos(PI_AGENT_MAX_ATTACHMENTS - photos.length));
    if (Platform.OS === "ios") {
      ActionSheetIOS.showActionSheetWithOptions(
        { options: ["Take photo", "Choose from photos", "Cancel"], cancelButtonIndex: 2 },
        (chosen) => {
          if (chosen === 0) {
            take();
          } else if (chosen === 1) {
            choose();
          }
        },
      );
      return;
    }
    Alert.alert("Add a photo", undefined, [
      { text: "Take photo", onPress: take },
      { text: "Choose from photos", onPress: choose },
      { text: "Cancel", style: "cancel" },
    ]);
  }

  const listeningOrFinishing = talkMode || dictation.state !== "idle";
  const sendable = !listeningOrFinishing && (draft.trim() !== "" || photos.length > 0);

  // What the assistant has under way: the reply it writes and the tools it runs, as they happen.
  const live = view === null ? null : liveTurn(view);
  const working = pending !== null || live?.working === true;
  // The live view brings the sent message as soon as the conversation holds it; until then its
  // copy from the composer stands in.
  const landedSince =
    pending === null
      ? 0
      : (messages ?? [])
          .slice((messages ?? []).findIndex((item) => item.id === pending.after) + 1)
          .filter((item) => item.kind === "user").length;
  const sentLanded = pending !== null && landedSince > 0;
  // Steers land after the message they follow, in the order they were said.
  const steersShown = pending === null ? [] : steers.slice(Math.max(0, landedSince - 1));

  const said: ChatItem[] = [
    ...(messages ?? []),
    ...(pending === null || sentLanded
      ? []
      : [
          {
            kind: "user" as const,
            id: "pending",
            text: pending.text,
            photos: pending.photos.map(({ uri }) => ({ kind: "sending" as const, uri })),
            files: [],
          },
        ]),
    ...steersShown.map((text, index) => ({
      kind: "user" as const,
      id: `steer-${steers.length - steersShown.length + index}`,
      text,
      photos: [],
      files: [],
    })),
  ];
  // The turn under way is drawn in one place from its first word to its last: what it said and ran
  // so far, then what it runs and writes now, in the order they happen. Until it has said or run
  // anything, an empty turn holds that place after the person's words.
  const newest = said.at(-1);
  const workingTurn = !working
    ? null
    : newest?.kind === "assistant"
      ? newest
      : { kind: "assistant" as const, id: "live", startedAt: new Date(), parts: [] };
  const shown = workingTurn === null || workingTurn === newest ? said : [...said, workingTurn];
  // Tools run in a row are one stretch of work, so the ones just finished stay in the card with
  // the ones running, rather than folding away between two tools.
  const lastPart = workingTurn?.parts.at(-1);
  const justFinished = lastPart?.kind === "work" ? lastPart.tools : [];
  const activeTools = [
    ...justFinished,
    ...(live?.tools ?? []).filter(
      (tool) => !justFinished.some((finished) => finished.toolCallId === tool.toolCallId),
    ),
  ];

  return (
    // The fade and the settings button stay outside the keyboard's view, which slides the chat up
    // while the keyboard opens, so they keep to the top of the screen throughout.
    <View style={styles.screen}>
      <KeyboardAvoidingView
        style={styles.screen}
        // Follows the keyboard frame by frame on the UI thread: the chat slides up with it, and the
        // list is laid out for the smaller space once, when it settles, rather than on every frame.
        behavior="translate-with-padding"
        automaticOffset
      >
        <WorkspaceFilesContext.Provider value={files}>
          <FoldScrollContext.Provider value={foldScroller}>
            <View style={styles.conversation}>
              {messages === null && error === null ? (
                <View style={styles.centered}>
                  <Spinner />
                </View>
              ) : (
                <Reanimated.FlatList
                  ref={list}
                  style={styles.messages}
                  // The list is inverted, so the top of its content is the bottom of the screen.
                  contentContainerStyle={[
                    styles.messagesContent,
                    {
                      paddingTop: composerHeight,
                      // Room past the top fade and the settings button for the oldest message.
                      paddingBottom: statusBarHeight + topFadeHeight + space.s300,
                    },
                  ]}
                  // Inverted so the newest message sits above the composer and the list opens there.
                  inverted
                  data={[...shown].reverse()}
                  keyExtractor={(message) => message.id}
                  ListEmptyComponent={
                    <Text style={styles.empty}>Ask your assistant anything.</Text>
                  }
                  renderItem={({ item }) =>
                    item.kind === "user" ? (
                      <View style={styles.userTurn}>
                        {item.photos.length === 0 ? null : (
                          <View style={styles.userPhotos}>
                            {item.photos.map((photo) => (
                              <UserPhotoView
                                key={photo.kind === "sent" ? photo.path : photo.uri}
                                session={session}
                                photo={photo}
                              />
                            ))}
                          </View>
                        )}
                        {item.text === "" && item.files.length === 0 ? null : (
                          <View style={styles.userMessage}>
                            {item.text === "" ? null : (
                              <Text selectable style={styles.userText}>
                                {item.text}
                              </Text>
                            )}
                            {item.files.map((name) => (
                              <Text key={name} style={styles.userFile}>
                                {name}
                              </Text>
                            ))}
                          </View>
                        )}
                      </View>
                    ) : (
                      <View
                        style={[
                          styles.assistantMessage,
                          // A reply of words alone is as wide as its widest bubble, so the time sits
                          // under that bubble's corner; cards keep the column's width.
                          // The turn under way keeps the column's width, so nothing shifts sideways as
                          // it grows.
                          item !== workingTurn &&
                            item.parts.every(
                              (part) => part.kind === "text" && !fillsColumn(part.text),
                            ) &&
                            styles.assistantWords,
                        ]}
                      >
                        {item.parts.map((part, index) =>
                          // The work the turn under way ended on shows in its activity card.
                          item === workingTurn &&
                          part === lastPart &&
                          part.kind === "work" ? null : (
                            <AssistantPartView
                              // A run keeps its card, and what the reader typed into it, as the turn grows.
                              key={part.kind === "run" ? codemodeRunKey(part.run) : index}
                              session={session}
                              part={part}
                            />
                          ),
                        )}
                        {item === workingTurn ? (
                          <>
                            <ActivityCard
                              tools={activeTools}
                              writing={(live?.writing ?? "") !== ""}
                            />
                            {live === null || live.writing === "" ? null : (
                              <View
                                style={[
                                  styles.assistantBubble,
                                  fillsColumn(live.writing) && styles.assistantFill,
                                ]}
                              >
                                <MarkdownText text={live.writing} />
                              </View>
                            )}
                          </>
                        ) : (
                          <Text style={styles.replyTime}>{timeFormat.format(item.startedAt)}</Text>
                        )}
                      </View>
                    )
                  }
                />
              )}

              <View
                style={[
                  styles.composerArea,
                  homeIndicatorHeight > 0 && styles.composerAreaAboveHomeIndicator,
                  keyboardVisible && styles.composerAreaAboveKeyboard,
                ]}
                // Only the field and the button take touches, so the list scrolls from the fade too.
                pointerEvents="box-none"
                onLayout={(event) => {
                  setComposerHeight(event.nativeEvent.layout.height);
                }}
              >
                {/* Messages scroll on under the composer and fade into the page, instead of meeting an
            edge above it. */}
                <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
                  <Defs>
                    <LinearGradient id="composer-fade" x1={0} y1={0} x2={0} y2={1}>
                      <Stop offset={0} stopColor={colors.bg} stopOpacity={0} />
                      <Stop offset={0.5} stopColor={colors.bg} stopOpacity={0.9} />
                      <Stop offset={1} stopColor={colors.bg} stopOpacity={1} />
                    </LinearGradient>
                  </Defs>
                  <Rect width="100%" height="100%" fill="url(#composer-fade)" />
                </Svg>
                {error === null ? null : <InlineAlert>{error}</InlineAlert>}
                {photos.length === 0 ? null : (
                  <View style={styles.composerPhotos}>
                    {photos.map((photo) => (
                      <View key={photo.id}>
                        <Image source={{ uri: photo.uri }} style={styles.composerPhoto} />
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel="Remove photo"
                          hitSlop={space.s100}
                          onPress={() => {
                            setPhotos((current) => current.filter(({ id }) => id !== photo.id));
                          }}
                          style={styles.composerPhotoRemove}
                        >
                          <Icon name="x" size={12} color={colors.panel} strokeWidth={3} />
                        </Pressable>
                      </View>
                    ))}
                  </View>
                )}
                <View style={styles.composer}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Add a photo"
                    disabled={pending !== null || photos.length >= PI_AGENT_MAX_ATTACHMENTS}
                    onPress={choosePhotoSource}
                    style={({ pressed }) => [styles.micButton, pressed && styles.sendButtonPressed]}
                  >
                    <Icon name="plus" size={20} color={colors.fg} strokeWidth={2} />
                  </Pressable>
                  <TextInput
                    style={styles.composerInput}
                    value={draft}
                    onChangeText={setDraft}
                    placeholder={
                      dictation.state === "listening"
                        ? "Listening…"
                        : talkMode
                          ? "Talk mode is on"
                          : "Message your assistant"
                    }
                    placeholderTextColor={colors.placeholder}
                    multiline
                  />
                  {/* One button: the microphone until there is something to send, then send. While it
                    listens it stays the microphone, which is how listening is stopped. */}
                  {sendable ? (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel="Send"
                      accessibilityState={{ busy: pending !== null }}
                      disabled={pending !== null || dictation.state !== "idle"}
                      onPress={() => void send()}
                      style={({ pressed }) => [
                        styles.sendButton,
                        pressed && styles.sendButtonPressed,
                        (pending !== null || dictation.state !== "idle") && styles.sendButtonBusy,
                      ]}
                    >
                      <Svg
                        width={20}
                        height={20}
                        viewBox="0 0 24 24"
                        fill="none"
                        stroke={colors.panel}
                        strokeWidth={2}
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      >
                        <Path d="M3.714 3.048a.498.498 0 0 0-.683.627l2.843 7.627a2 2 0 0 1 0 1.396l-2.842 7.627a.498.498 0 0 0 .682.627l18-8.5a.5.5 0 0 0 0-.904z" />
                        <Path d="M6 12h16" />
                      </Svg>
                    </Pressable>
                  ) : (
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={
                        talkMode
                          ? "End talk mode"
                          : dictation.state !== "idle"
                            ? "Stop speaking"
                            : talkModeSetting
                              ? "Start talk mode"
                              : "Speak"
                      }
                      accessibilityState={{ busy: dictation.state === "finishing" }}
                      disabled={dictation.state === "finishing"}
                      onPress={() => void toggleDictation()}
                      style={({ pressed }) => [
                        // The primary action while idle; the raised surface while it works.
                        listeningOrFinishing ? styles.micButton : styles.sendButton,
                        (talkMode || dictation.state === "listening") && styles.micButtonListening,
                        pressed && styles.sendButtonPressed,
                      ]}
                    >
                      {dictation.state === "finishing" ? (
                        <Spinner />
                      ) : talkMode || dictation.state === "listening" ? (
                        <View style={styles.stopSquare} />
                      ) : (
                        <Svg
                          width={20}
                          height={20}
                          viewBox="0 0 24 24"
                          fill="none"
                          stroke={colors.panel}
                          strokeWidth={2}
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        >
                          <Path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z" />
                          <Path d="M19 10v2a7 7 0 0 1-14 0v-2" />
                          <Path d="M12 19v3" />
                        </Svg>
                      )}
                    </Pressable>
                  )}
                </View>
              </View>
            </View>
          </FoldScrollContext.Provider>
        </WorkspaceFilesContext.Provider>

        <SettingsSheet
          visible={settingsOpen}
          onClose={() => {
            setSettingsOpen(false);
          }}
          serverUrl={session.baseUrl}
          speechLanguage={speechLanguage}
          onSpeechLanguageChange={(language) => {
            setSpeechLanguage(language);
            void storeSpeechLanguage(language);
          }}
          talkMode={talkModeSetting}
          onTalkModeChange={(on) => {
            setTalkModeSetting(on);
            // Turning the setting off ends a talk that is underway; turning it on starts none.
            if (!on && talkMode) {
              void stopTalking();
            }
          }}
          onSignOut={() => {
            setSettingsOpen(false);
            onSignOut();
          }}
        />
      </KeyboardAvoidingView>
      {/* Messages scroll on under the status bar and fade out there. */}
      <Svg
        style={[styles.topFade, { height: statusBarHeight + topFadeHeight }]}
        pointerEvents="none"
      >
        <Defs>
          <LinearGradient id="top-fade" x1={0} y1={0} x2={0} y2={1}>
            <Stop offset={0} stopColor={colors.bg} stopOpacity={1} />
            <Stop
              offset={statusBarHeight / (statusBarHeight + topFadeHeight)}
              stopColor={colors.bg}
              stopOpacity={0.9}
            />
            <Stop offset={1} stopColor={colors.bg} stopOpacity={0} />
          </LinearGradient>
        </Defs>
        <Rect width="100%" height="100%" fill="url(#top-fade)" />
      </Svg>
      {/* One face for the whole chat, across from the settings button, rather than one beside
          every reply. It thinks while a turn runs. */}
      <View
        style={[styles.floatingFace, { top: statusBarHeight + space.s100 }]}
        pointerEvents="none"
      >
        <AgentFace motion={working ? "thinking" : "lively"} />
        <Text style={styles.faceLabel}>Assistant</Text>
      </View>
      <SettingsButton
        top={statusBarHeight + space.s100}
        onPress={() => {
          setSettingsOpen(true);
        }}
      />
    </View>
  );
}

/**
 * Where a file of the person's own scope opens in Leyway's files explorer on the web. Page
 * addresses name a personal scope by its user's ID alone, without the jurisdiction the API's carry.
 */
function filesExplorerUrl(session: Session, path: string) {
  const user = encodeBackofficeScopeForPath(backofficeUserIdCodec.format(session.scope));
  const file = path.split("/").filter(Boolean).map(encodeURIComponent).join("/");
  return `${session.baseUrl}/backoffice/files/user/${user}/${file}`;
}

/** A photo a message carries: read from the workspace once sent, from the phone until then. */
function UserPhotoView({ session, photo }: { session: Session; photo: UserPhoto }) {
  const [sent, setSent] = useState<string | null>(null);
  const path = photo.kind === "sent" ? photo.path : null;

  useEffect(() => {
    if (path === null) {
      return undefined;
    }
    let current = true;
    readWorkspaceImage(session, path).then(
      (address) => {
        if (current) {
          setSent(address);
        }
      },
      // A photo that cannot be read keeps its empty frame; the message still says what was asked.
      () => {},
    );
    return () => {
      current = false;
    };
  }, [session, path]);

  const uri = photo.kind === "sending" ? photo.uri : sent;
  return (
    <View style={[styles.userPhoto, photo.kind === "sending" && styles.userPhotoSending]}>
      {uri === null ? null : (
        <Image
          accessibilityLabel="Photo"
          source={{ uri }}
          style={StyleSheet.absoluteFill}
          resizeMode="cover"
        />
      )}
    </View>
  );
}

/** One thing the assistant's turn showed: what it said, or what one of its programs showed. */
function AssistantPartView({ session, part }: { session: Session; part: AssistantPart }) {
  switch (part.kind) {
    case "text":
      return (
        <View style={[styles.assistantBubble, fillsColumn(part.text) && styles.assistantFill]}>
          <MarkdownText text={part.text} />
        </View>
      );
    case "work":
      return <WorkSummary tools={part.tools} />;
    case "interface":
      return (
        // The design system's ChatInterface. It only reports, so nothing in it takes input.
        <View style={styles.interface}>
          <GeneratedUi ui={part.ui} input={null} />
        </View>
      );
    case "invalid-interface":
      return <InterfaceUnavailable message={part.message} />;
    case "run":
      return <WorkflowRunCard session={session} run={part.run} />;
  }
  throw new Error("Unsupported part of an assistant's turn.", { cause: part satisfies never });
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

// Each style follows the design system component it stands in for; sizes are Tailwind's (text-sm
// is 14/20, text-xs 12/16), and fields are 16px, as the design system makes them on touch screens.
const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  centered: { flex: 1, alignItems: "center", justifyContent: "center" },

  // AuthorizationScreen: the lockup over the one task, on a screen surface.
  signIn: { flex: 1, justifyContent: "center", padding: space.s300, gap: space.s400 },
  task: { ...surfaces.screen, padding: space.s150, gap: space.s150 },
  taskHeader: {
    gap: space.s100,
    paddingBottom: space.s150,
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  title: { fontFamily: fonts.semibold, fontSize: 20, lineHeight: 28, color: colors.fg },
  description: { fontFamily: fonts.regular, fontSize: 14, lineHeight: 20, color: colors.muted },

  // Field and Input.
  field: { gap: space.s100 },
  label: { fontFamily: fonts.semibold, fontSize: 14, lineHeight: 20, color: colors.fg },
  input: {
    ...surfaces.raised,
    minHeight: 44,
    paddingHorizontal: space.s100,
    paddingVertical: space.s100,
    fontFamily: fonts.regular,
    fontSize: 16,
    color: colors.fg,
  },
  dimmed: { opacity: 0.5 },

  // DeviceAuthorizationReview's code.
  code: { gap: space.s050 },
  caption: {
    fontFamily: fonts.regular,
    fontSize: 10,
    lineHeight: 15,
    letterSpacing: 2.4,
    textTransform: "uppercase",
    color: colors.muted2,
  },
  userCode: {
    fontFamily: fonts.mono,
    fontSize: 24,
    lineHeight: 32,
    letterSpacing: 4.3,
    fontVariant: ["tabular-nums"],
    color: colors.fg,
  },

  messages: { flex: 1 },
  conversation: { flex: 1 },
  messagesContent: { paddingHorizontal: space.s200 },
  topFade: { position: "absolute", top: 0, left: 0, right: 0 },
  // A pill of the settings button's height and surface, mirrored on the left. Its left padding is
  // the gap between the face and the pill's edge above and below it, so the face sits evenly in
  // the pill's round end.
  floatingFace: {
    ...surfaces.raised,
    position: "absolute",
    left: space.s150,
    height: 44,
    borderRadius: 22,
    flexDirection: "row",
    alignItems: "center",
    gap: space.s100,
    paddingLeft: space.s150,
    paddingRight: space.s200,
  },
  // The list is inverted, which flips its empty component too; this flips it back.
  empty: {
    marginTop: space.s300,
    textAlign: "center",
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 20,
    color: colors.muted,
    transform: [{ scaleY: -1 }],
  },
  // ChatUserMessage: right-aligned on the raised surface, so what the reader wrote reads as theirs.
  // What the person wrote: a stone bubble on the right, its corner nearest the composer tighter,
  // as a speech bubble's tail would be.
  // Everything one message carried: its photos, then its words.
  userTurn: { alignItems: "flex-end", gap: space.s100, marginBottom: space.s300 },
  userPhotos: {
    flexDirection: "row",
    flexWrap: "wrap",
    justifyContent: "flex-end",
    gap: space.s100,
    maxWidth: "85%",
  },
  userPhoto: {
    width: 144,
    height: 144,
    borderRadius: 16,
    overflow: "hidden",
    backgroundColor: colors.stone,
  },
  userPhotoSending: { opacity: 0.6 },
  userFile: { fontFamily: fonts.medium, fontSize: 13, lineHeight: 20, color: colors.muted },
  userMessage: {
    maxWidth: "85%",
    borderRadius: 20,
    borderBottomRightRadius: 6,
    backgroundColor: colors.stone,
    paddingHorizontal: space.s200,
    paddingVertical: space.s100,
  },
  userText: { fontFamily: fonts.regular, fontSize: 15, lineHeight: 24, color: colors.fg },
  // What the assistant said and showed, each a card of its own, over the time it replied.
  assistantMessage: { marginBottom: space.s400, gap: space.s100 },
  // As wide as its words, up to the column, with its top left corner tighter.
  assistantBubble: {
    ...surfaces.soft,
    alignSelf: "flex-start",
    maxWidth: "100%",
    borderTopLeftRadius: 6,
    paddingHorizontal: space.s200,
    paddingVertical: space.s150,
  },
  assistantWords: { alignSelf: "flex-start", maxWidth: "100%" },
  // Any reply but a single plain paragraph takes the column's width outright. Sized to its words
  // instead, a list shrank the reply to its heading's width, and a table left it thousands of
  // points taller than its content; both were measured on a phone.
  assistantFill: { alignSelf: "stretch" },
  faceLabel: { fontFamily: fonts.semibold, fontSize: 14, lineHeight: 20, color: colors.fg },
  replyTime: {
    alignSelf: "flex-end",
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 16,
    fontVariant: ["tabular-nums"],
    color: colors.muted2,
  },
  interface: { ...surfaces.soft, padding: space.s150 },

  // A messaging app's composer: a pill that grows with the draft, beside a round send button that
  // stays on its last line.
  composerArea: {
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
    padding: space.s150,
    // Room above the field for the fade to begin in.
    paddingTop: space.s300,
    gap: space.s100,
  },
  // The home indicator's own inset already holds the composer off the screen's edge, so the
  // composer sits close above it rather than a full margin higher.
  composerAreaAboveHomeIndicator: { paddingBottom: space.s025 },
  // The keyboard covers the home indicator, so nothing else holds the composer off its top edge.
  composerAreaAboveKeyboard: { paddingBottom: space.s150 },
  // The photos the next message carries, above the field, each with a button that takes it out.
  composerPhotos: { flexDirection: "row", flexWrap: "wrap", gap: space.s100 },
  composerPhoto: { width: 64, height: 64, borderRadius: 12, backgroundColor: colors.stone },
  composerPhotoRemove: {
    position: "absolute",
    top: space.s050,
    right: space.s050,
    width: 20,
    height: 20,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: "rgba(11, 11, 10, 0.6)",
  },
  composer: { flexDirection: "row", alignItems: "flex-end", gap: space.s100 },
  composerInput: {
    flex: 1,
    minHeight: 44,
    maxHeight: 144,
    // Half the one-line height, so a single line is a pill and more lines keep its corners.
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.selectedBorder,
    backgroundColor: colors.selectedBg,
    paddingHorizontal: space.s200,
    paddingVertical: space.s100,
    fontFamily: fonts.regular,
    fontSize: 16,
    lineHeight: 24,
    color: colors.fg,
    textAlignVertical: "center",
  },
  sendButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.accent,
  },
  // The microphone: the raised surface beside send, filled while it listens.
  micButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.selectedBorder,
    backgroundColor: colors.selectedBg,
  },
  micButtonListening: { borderColor: colors.failed, backgroundColor: colors.failedBg },
  stopSquare: { width: 14, height: 14, borderRadius: 2, backgroundColor: colors.failed },
  sendButtonPressed: { transform: [{ scale: 0.94 }] },
  sendButtonBusy: { opacity: 0.6 },
});
