# @leyway/design-system

## 0.3.0

### Minor Changes

- 57a006f: feat: `LandingFooter`, `MarketplaceListingCard`, `requestLocale`, and the scope and
  project menus' contents, `ScopeMenuItems` and `ProjectMenuItems`, join the design system. The
  landing header's, footer's, and landing sections' links between the site and the app load the
  other as a document, at the origin `AppOriginsProvider` names for it.

### Patch Changes

- 9117858: feat: `EmptyState` says quietly that a list has nothing yet, with a small Leyway mark
  pressed into the surface over soft text, unboxed. `SegmentedNav` switches between views of one
  place, each at its own URL. `SourceCatalog` takes what it lists (`itemNoun`), its search examples
  (`searchExamples`), and what to show when it has nothing (`empty`).
- f60baf4: feat: `SourceCatalog` fills its parent's height and scrolls its list inside itself, shows
  `pendingCategories` with their expected counts while items load, keeps each group's items in the
  order given, and marks items that need `attention` with a warning border on their icon. To
  migrate, bound the parent's height, sort `items` yourself, rename `status` to `attention` (a
  reason the source needs attention, or null), and pass `pendingCategories`, `complete`, and
  `footer`.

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
