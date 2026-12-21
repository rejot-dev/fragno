# Leyway mobile

A React Native (Expo) app for Leyway: sign in and talk to your assistant.

```sh
pnpm --filter @fragno-apps/leyway-mobile start   # then press i (iOS) or a (Android)
```

## How it works

- **Sign-in** uses the OAuth device flow. For now it signs in as the CLI's client
  (`/api/backoffice/cli-config`), so the approval page names Leyway CLI; it moves to its own Leyway
  App client (`/api/backoffice/app-config`) once servers serve it. The app opens the approval page
  in an in-app browser and polls until it is approved. The refresh token is kept in the device's
  secure store.
- **Credentials**: the OAuth token is exchanged at `/api/backoffice/execution-token` for a 15-minute
  credential in the person's own scope (`user:<id>`), renewed as it expires.
- **Chat** calls the versioned API (`/api/v0`) on the built-in `assistant` agent:
  `pi.prompt.submit`, then `pi.prompt.get` until the turn ends, then `pi.agent.history`, whose
  entries hold what the assistant said and what its codemode programs showed.
- **Live view**: the chat follows the assistant's `pi.agent.watch` WebSocket (`src/live.ts`), as the
  web chat does: the whole conversation view once, then Chord delta ops. Its newest entries are
  merged into the history read at start, the reply shows as it is written, and the tools the turn
  runs show in an activity card (`src/activity.tsx`), a codemode program with each call it makes. A
  finished turn keeps its tools folded to one line. `pi.prompt.get` is still asked for whether the
  turn ended or failed.
- **Generated interfaces**: an interface a program or a workflow step returns is drawn by
  `src/generated-ui.tsx`, a React Native registry for the web's json-render catalog
  (`@fragno-private/backoffice-ui/catalog`). Charts, file uploads, and the web's host widgets say
  they cannot be shown yet.
- **Workflow runs** the assistant started or showed appear as cards (`src/workflow-run.tsx`), read
  with `workflow.instances.get` and `workflow.instances.history` and asked about again while they
  can change. A step's form sends its event with `workflow.instances.send-event`; Stop calls
  `workflow.instances.terminate`.

- **Photos**: the composer's plus button takes a photo or chooses some from the library
  (`src/photos.ts`). Each is scaled to 1600 pixels and saved as a JPEG, so it fits a workspace file,
  uploaded with `state.writeFileBytes` under the assistant's uploads when the message is sent, and
  named in the message as the web chat names its attachments.
- **Pictures** in a reply (`![…](…)`), moving ones included, are drawn with `expo-image`: from the
  web by their address, or from the workspace by their path, read with `state.readFileBytes`.
- **Voice**: the microphone button streams 16-bit PCM from `expo-audio`'s `useAudioStream` to the
  API's `reson8.realtime.stream` WebSocket (bearer header, no ticket), and the words appear in the
  composer as they are recognized, to edit before sending. Audio is billed to the person's own
  scope.
- **Talk mode** is a setting for what the microphone button does; turning it on starts nothing. With
  it on, the button starts a conversation that listens, sends what was heard after a 2-second pause,
  reads the answer aloud with `expo-speech`, and listens again, until the button is tapped again or
  the setting is turned off.

## Builds

Full builds run on Expo's cloud (EAS), in the project `@niklasrejot/leyway`; `eas.json` holds the
profiles. `preview` makes a build to install on registered devices, `production` one for the stores.

```sh
pnpm dlx eas-cli@28.5.0 device:create                     # once per iPhone: registers it
pnpm --filter @fragno-apps/leyway-mobile build:ios        # asks for the Apple Developer sign-in
```

The builder has no compiled packages, so `eas-build-post-install` builds the two the app loads from
`dist`, `@leyway/api` and `@leyway/client`, before the JavaScript is bundled.

The icon and the splash screen's mark in `assets/` are rendered from the web app's
`apps/backoffice/public/favicon.svg`, the Leyway mark.

## Local development

The server field on the sign-in screen defaults to `https://app.leyway.com`. Against a local
Backoffice, use `http://localhost:<port>` from the iOS simulator; it is rewritten to `127.0.0.1`,
the local auth issuer. The Android emulator and physical devices cannot reach that issuer, so use a
deployed server there.
