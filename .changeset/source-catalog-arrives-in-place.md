---
"@leyway/design-system": patch
---

feat: `SourceCatalog` fills its parent's height and scrolls its list inside itself, shows
`pendingCategories` with their expected counts while items load, keeps each group's items in the
order given, and marks items that need `attention` with a warning border on their icon. To migrate,
bound the parent's height, sort `items` yourself, rename `status` to `attention` (a reason the
source needs attention, or null), and pass `pendingCategories`, `complete`, and `footer`.
