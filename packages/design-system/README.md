# @leyway/design-system

Leyway's design system: theme tokens, component styles, and React components, built on Tailwind CSS
v4 and Base UI.

## Install

```bash
pnpm add @leyway/design-system react react-dom react-router
```

## Set up the styles

Import the theme and component styles into your Tailwind entry stylesheet, after Tailwind itself:

```css
@import "tailwindcss";
@import "@leyway/design-system/theme.css";
@import "@leyway/design-system/components.css";
```

The theme adds the package to Tailwind's sources, so the classes its components use are generated.
It also defines the spacing tokens (`p-card`, `gap-space-200`, …), colors, and the self-hosted brand
fonts.

## Use the components

Each component has its own entry point, named after its folder:

```tsx
import { Button } from "@leyway/design-system/controls/button";
import { Icon } from "@leyway/design-system/icon";
import { cn } from "@leyway/design-system/cn";
```

To preload the brand fonts for the first paint, link the URLs from
`@leyway/design-system/brand-font`. They point at the same files as the stylesheet's `@font-face`
rules, so your bundler has to handle `new URL(…, import.meta.url)` (Vite, Rollup, webpack 5, and
Parcel do).

## Stability

Components marked stable in Storybook are ones we can vouch for: they work properly, and their
interface and functionality are likely to stay as they are. Any other component may still change its
props, behavior, or name, or be removed.
