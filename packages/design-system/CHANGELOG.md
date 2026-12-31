# @leyway/design-system

## 0.3.0

### Minor Changes

- df8b42a: feat: `LandingAnalyticsConsent` is a bar along the bottom of the page that asks for
  analytics cookies, in English and Dutch. While it is open the page does not scroll: each attempt
  lifts the bar in proportion and lets it fall back. `CookieSettingsProvider` lets `LandingFooter`
  show a "Cookie settings" link that reopens it; without the provider the footer shows none.
  `LandingBookACall` moves into the bar's right end while it is open, or just above it on a phone.
- 7164733: feat: tables follow a calmer design. Labels, captions, and column headings read in
  sentence case instead of spaced capitals. Surface panels inset their content 16px from the edges.
  A section's title is 16px. `SurfaceTable`'s headings are a slim 12px row, its rows 14px with the
  first column in the text colour, and a group row heads a block of its lines, which drop the rules
  between them. A field in a panel's header drops its raised shadow. `SearchInput` is a search field
  with a search icon. `BackofficeStatusDot` shows a status as a dot in its tone beside its label,
  for table rows. `SurfacePagination` closes a paged table with what it shows, which page it is, and
  square buttons to the pages around it. `AppAuthLayout`'s card is a `Surface` of the `screen`
  variant.
- d6bb86c: fix: `react-email` is now an optional peer dependency, so installing the design system no
  longer pulls in the React Email CLI; if you import `brand/transactional-email`, install
  `react-email` yourself.
- 47529bb: feat!: the landing page gains `LandingWorkflows`, a timeline of a request becoming a
  workflow and running, `LandingIntegrations`, the supported integrations by category, and
  `LandingReveal`, which brings a part of the page in as it is first scrolled to.
  `LandingHowItWorks` is three cards on the screen surface, with a hub that shows the ways to reach
  the assistant. `LandingHeader` is taller, marks the current docs link, and casts a light shadow;
  `LandingFooter` shows the Dutch flag. The hero's copy is centered, and the homepage no longer
  lists the cases.

  Breaking: `LandingHomeSections` now requires `preview`, the dashboard preview shown under the
  hero, and `integrations`, the list `LandingIntegrations` shows. `LandingGetStarted` no longer
  takes `customerLogos`, and `LandingCustomerId` is gone: the homepage no longer shows customers'
  logos.

- 7164733: feat: `react-email` is an optional peer dependency, so installing the design system no
  longer installs it. Install it beside the design system to import `brand/transactional-email`.
- 57a006f: feat: `LandingFooter`, `MarketplaceListingCard`, `requestLocale`, and the scope and
  project menus' contents, `ScopeMenuItems` and `ProjectMenuItems`, join the design system. The
  landing header's, footer's, and landing sections' links between the site and the app load the
  other as a document, at the origin `AppOriginsProvider` names for it.

### Patch Changes

- 7d14de4: feat: `ArtifactsView` lists a site before what it serves is known: `ArtifactSiteServing`
  can be `loading`.
- d32772d: feat: `Checkbox` takes any content as its `description`, such as text with a link, and
  centres its box on the label's first line.
- 5c34259: fix: `LandingAnalyticsConsent` says that consent also covers session recordings, in
  English and Dutch.
- faf68d9: feat: `CopyButton` copies text that is still being fetched: a `value` function may return
  a promise, which is copied once it resolves.
- 008f071: feat: `LandingFooter` links to the blog under Company, in the page's language.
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
