---
"@leyway/design-system": patch
---

feat: `EmptyState` says quietly that a list has nothing yet, with a small Leyway mark pressed into
the surface over soft text, unboxed. `SegmentedNav` switches between views of one place, each at its
own URL. The sidebar lists the current section's places under its item (`currentSubItems` on
`SidebarNavigation`, `subItems` on `SidebarNavigationItem`), unfolding as the section opens, and
scrolls when they outgrow the window. `SourceCatalog` takes what it lists (`itemNoun`), its search
examples (`searchExamples`), and what to show when it has nothing (`empty`).
