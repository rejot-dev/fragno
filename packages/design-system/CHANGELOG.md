# @leyway/design-system

## 0.2.0

### Minor Changes

- 0b5a9b8: feat: `AgentRosterAssistant` takes `onWrite`, which opens the conversation beside the
  page, in place of `write`; the card is for the reader's own assistant, which they always write to
  there. Browser tabs, their menu rows, and sidebar items round their height up to a whole pixel, so
  WebKit no longer shows a faint line of the header's divider under the selected tab.

### Patch Changes

- c554e93: feat: `LocalTimestamp` shows a moment in the reader's time zone on a 24-hour clock,
  rendering UTC on the server until the browser hydrates.

## 0.1.0

### Minor Changes

- f69e4b4: feat: publish the Leyway design system to npm, built to JavaScript, declarations,
  stylesheets, and fonts.
