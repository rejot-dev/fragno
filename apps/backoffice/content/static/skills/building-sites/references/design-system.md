# The design system's components and colours

`@leyway/design-system`'s React components for a site's pages, each imported from its own entry
point, such as `import { Metric } from "@leyway/design-system/data/metric"`. Props below are those a
page sets most; a prop without `?` is required, and `null` is how a component is told it has none,
such as `actions={null}`. A component's full props are in its types, at
`https://unpkg.com/@leyway/design-system@<version>/dist/components/<entry>.d.ts`, such as
`…/dist/components/data/metric.d.ts`.

A `tone` is one of `"info"`, `"live"`, `"waiting"`, `"failed"`, and `"muted"`.

## Layout

A page is a `PageHeading` above `SurfaceSection`s, as the starter's is: its figures in
`SurfaceFacts`, its records in a `SurfaceTable`, and a chart or a form in a `SurfacePanelBody`.

- `layout/page-heading`: `PageHeading { eyebrow, title, meta, actions }`: the page's title row, with
  context above, a note under it, and actions at the end.
- `layout/surface-panel`: `SurfaceSection { title, meta, actions, children }`: a raised panel headed
  by its title, one per thing the page shows. `SurfaceCard { children }`: the page's one table or
  form, under the page's own heading. Inside them, each part ruled off from the last:
  - `SurfaceFacts { items: [{ key, label, value }] }`: the figures, such as a total and its parts.
  - `SurfaceTable { columns, children }` of `SurfaceTableRow { columns, cells }`, closed by a
    `SurfaceTableTotalRow { columns, cells }`: records, with a status as a `BackofficeStatusDot`.
  - `SurfacePagination { summary, page, totalPages, loading, onPage }`: a table's last row when it
    shows records a page at a time, such as "Showing 1–20 of 137 orders" and "Page 1 of 7".
  - `SurfacePanelBody { children }`: a chart or a form, with the panel's padding.
- `layout/labeled-section`: `LabeledSection { label, action?, children }`: a small uppercase caption
  over content.
- `layout/section-disclosure`: `SectionDisclosure { label, children }`: a section opened on demand.

A table's columns are `{ label, align: "start" | "end" }`; end-aligned columns hold figures.

## Data

- `data/record-list`: `RecordList { items: [{ key, title, detail?, status?, tone }], totalCount? }`:
  records, each with a status light.
- `data/key-value-list`: `KeyValueList { columns: 1 | 2, items: [{ key, label, value }] }`: short
  facts.
- `data/detail-list`: `DetailList { items: [{ key, label, value }] }`: labels beside long values,
  such as URLs.
- `data/progress-meter`: `ProgressMeter { tone, label, percent, detail? }`: completion of a bounded
  job.
- `data/stacked-bar-chart`:
  `StackedBarChart { series: [{ id, label }], buckets: [{ id, label, values: { [seriesId]: number } }], ariaLabel }`:
  bars over time, split by series, with a legend.
- `data/spark-bars`: `SparkBars { values, ariaLabel }`: a word-sized trend inside a table or list.
- `data/local-timestamp`: a time in the viewer's time zone.
- `data/code-block`: code or other preformatted text.

## Controls and feedback

- `controls/button`: `Button { variant, ...button }`, with `variant` one of `"accent"`,
  `"secondary"`, `"ghost"`, `"solid"`, `"danger"`; `ButtonLink` and `IconButtonLink` render
  react-router's `Link`.
- `icon`: `Icon { name, className }`: a Feather icon by its name, such as `"plus"` or `"download"`;
  in a button before its label, at `className="size-4"`, as the starter's buttons have one.
- `controls/field`: `Field { label, description?, error?, required?, children }` around an input;
  `CheckboxField { label, checked, onCheckedChange }`.
- `controls/input`, `controls/text-area`: `Input` and `TextArea`, with the props of `<input>` and
  `<textarea>`.
- `controls/search-input`: `SearchInput`, an `Input` with a search icon, for filtering a table; its
  `className` sizes it, such as `w-56`, in a section's `actions`.
- `controls/select`:
  `Select { options: [{ label, value }], value?, onValueChange?, name?, placeholder? }`.
- `controls/checkbox`, `controls/switch`, `controls/radio-cards`:
  `Checkbox { children, checked?, onCheckedChange? }`; `Switch { label, checked, onCheckedChange }`;
  `RadioCards { label, name, value, options: [{ value, label, description }], onValueChange }`.
- `overlays/dialog`: `Dialog { open, onOpenChange, title, description, children }`: a modal the page
  opens and closes.
- `feedback/callout`: `Callout { tone, title, children }`: a short note set apart.
- `feedback/inline-alert`: `InlineAlert { children }`: an error beside what it is about, such as a
  form's.
- `feedback/status-dot`: `BackofficeStatusDot { tone, children }`: a status as a dot in its tone
  beside its label, for a table's rows.
- `feedback/status-light`: `BackofficeStatusLight { tone?, children }`: a status as a tinted pill,
  for a status that stands alone.
- `feedback/system-state`: `BackofficeSystemState { tone: "empty" | "error", title, description? }`:
  what a page or panel shows with nothing to show, or after failing.
- `navigation/tab-header`: `BackofficeTabHeader { trail, items, ariaLabel, trailing, options }`:
  tabs, each `{ id, label, icon }` with `to` or `onSelect`; switching in place needs Base UI's
  `Tabs`, as Frontend describes.

## Charts

`StackedBarChart` draws bars over time, filling its container's width: put it in a
`SurfacePanelBody`, with a bucket per hour or day over a dozen or more, as the starter has 14 days;
few buckets draw a few wide blocks. `SparkBars` draws a small trend. The design system has no other
charts. Draw any other chart, such as a line or a share of a whole, as an inline `<svg>` in a
component of the site's own, coloured with the tokens below through `var(...)`, so it follows the
theme, dark included.

## Colours

Colours are CSS variables under `data-backoffice-root`, used in classes such as
`text-[var(--bo-muted)]` and in SVG attributes such as `fill="var(--bo-series-1)"`.

- **Text:** `--bo-fg` for text, `--bo-muted` for secondary text such as axis labels, `--bo-muted-2`
  for the quietest.
- **Surfaces:** `--bo-bg` for the page, `--bo-panel` for a raised panel, `--bo-border` for its
  rules.
- **Series:** `--bo-series-1` to `--bo-series-7`, in this order, one per series, as
  `StackedBarChart` colours its own.
- **Grid:** `--bo-grid` holds red, green, and blue alone, for gridlines with an opacity:
  `stroke="rgba(var(--bo-grid), 0.45)"`.
- **Status:** `--bo-live`, `--bo-waiting`, and `--bo-failed`, each with a `-bg` beside it, such as
  `--bo-failed-bg`, for a figure or band that reports a state.
