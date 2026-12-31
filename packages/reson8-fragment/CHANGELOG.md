# @fragno-dev/reson8-fragment

## 0.1.0

### Minor Changes

- 300d951: feat!: the client's `openRealtimeSocket` streams realtime sessions through a relay that
  holds the credentials, instead of to Reson8 with a token, and the prerecorded route accepts
  `model`. Stores created directly take `openSocket` in place of `ensureToken` and
  `realtimeBaseUrl`; pass `openReson8RealtimeSocketWithToken({ ensureToken, realtimeBaseUrl })` for
  the previous behavior.

### Patch Changes

- dbef0b7: fix: a realtime transcriber stopped or disconnected while its microphone starts, or while
  its socket's URL resolves, releases the microphone and opens no socket.

## 0.0.4

### Patch Changes

- 35ceba1: feat: export Reson8 prerecorded transcription schemas.
- 7b699e8: fix: explain upstream Reson8 errors with their RFC 7807 `detail` or `title` instead of a
  generic "upstream request failed" message.
- f856070: Ensure all non-private packages include repository metadata in their `package.json`
  entries.
- Updated dependencies [a8010b8]
- Updated dependencies [0186a7a]
- Updated dependencies [fe0e92d]
- Updated dependencies [9ea7170]
- Updated dependencies [03d5a5c]
- Updated dependencies [bfe589e]
- Updated dependencies [6cc8f36]
- Updated dependencies [4944ecf]
- Updated dependencies [d9ac2a3]
- Updated dependencies [ff3673f]
- Updated dependencies [2e7263b]
- Updated dependencies [801e6ab]
- Updated dependencies [7a60491]
- Updated dependencies [3570c2a]
- Updated dependencies [d125074]
- Updated dependencies [8afaf3d]
- Updated dependencies [3328fe3]
- Updated dependencies [e2cad8d]
- Updated dependencies [5e0cfe8]
  - @fragno-dev/core@0.2.3

## 0.0.3

### Patch Changes

- 0020e39: fix: align nanostores dependencies on version 1.2 across Fragno packages
- Updated dependencies [0020e39]
  - @fragno-dev/core@0.2.2

## 0.0.2

### Patch Changes

- Updated dependencies [3e2ff94]
- Updated dependencies [f34d7d7]
- Updated dependencies [4d141f8]
- Updated dependencies [c8841b5]
- Updated dependencies [83f6223]
- Updated dependencies [567c3b3]
- Updated dependencies [8a2da9d]
- Updated dependencies [93fa469]
- Updated dependencies [b3ad7eb]
- Updated dependencies [9eeba53]
- Updated dependencies [2ae432c]
- Updated dependencies [9f87189]
- Updated dependencies [0f9b7ef]
- Updated dependencies [f4aedad]
- Updated dependencies [f042c9d]
- Updated dependencies [7bda0b2]
- Updated dependencies [b84a3d0]
  - @fragno-dev/core@0.2.1
