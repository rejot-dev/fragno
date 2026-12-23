import type { ComponentProps, ReactNode } from "react";
import { Link } from "react-router";

import { cn } from "../../cn";

// Buttons look like the sidebar's navigation items: 4px corners, a 1px border, sentence-case
// semibold text, and the active item's offset shadow. solid, accent, and secondary take the active
// item's raised surface, ghost is that surface with a transparent background, and danger is that
// surface with failure-coloured text for destructive or rejecting actions.
export type ButtonVariant = "accent" | "secondary" | "ghost" | "solid" | "danger";

const BASE =
  "inline-flex min-h-11 items-center justify-center gap-space-100 rounded-[4px] border px-space-100 text-sm font-semibold transition-[background-color,border-color,box-shadow,color,scale] duration-150 ease-out focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:outline-none active:scale-[0.96] disabled:cursor-not-allowed disabled:opacity-60 disabled:active:scale-100";

const SELECTED_SURFACE =
  "border-[color:var(--bo-selected-border)] bg-[var(--bo-selected-bg)] text-[var(--bo-fg)] shadow-[var(--bo-selected-shadow)] hover:bg-[var(--bo-panel-2)]";

const VARIANTS: Record<ButtonVariant, string> = {
  accent: SELECTED_SURFACE,
  // An app's sign-in sets --bo-cta-* to its own colour (AppAuthLayout); elsewhere they are unset
  // and solid is the raised surface like the others.
  solid:
    "border-[color:var(--bo-cta-bg,var(--bo-selected-border))] bg-[var(--bo-cta-bg,var(--bo-selected-bg))] text-[var(--bo-cta-fg,var(--bo-fg))] shadow-[var(--bo-selected-shadow)] hover:border-[color:var(--bo-cta-bg-hover,var(--bo-selected-border))] hover:bg-[var(--bo-cta-bg-hover,var(--bo-panel-2))]",
  secondary: SELECTED_SURFACE,
  // cn's tailwind-merge lets the later classes replace the surface's background and foreground.
  ghost: cn(SELECTED_SURFACE, "bg-transparent"),
  danger: cn(SELECTED_SURFACE, "text-[var(--bo-failed)]"),
};

/** A button's look, for a control that must be another element, such as a disclosure's summary. */
export function buttonClassName(variant: ButtonVariant, className: string | undefined) {
  return cn(BASE, VARIANTS[variant], className);
}

export function Button({
  variant,
  className,
  type = "button",
  ...props
}: ComponentProps<"button"> & { variant: ButtonVariant }) {
  // Defaults to type="button" so a button inside a form never submits by accident.
  return <button type={type} className={buttonClassName(variant, className)} {...props} />;
}

// Navigation that should read as an action. Renders a router link, so it keeps client-side
// navigation, prefetching, and middle-click behavior that a button with onClick would lose.
export function ButtonLink({
  variant,
  className,
  ...props
}: ComponentProps<typeof Link> & { variant: ButtonVariant }) {
  return <Link className={buttonClassName(variant, className)} {...props} />;
}

const ICON_BUTTON =
  "inline-flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-[4px] text-[var(--bo-muted)] transition-[background-color,color,scale] duration-150 ease-out hover:bg-[var(--bo-panel-2)] hover:text-[var(--bo-fg)] focus-visible:ring-2 focus-visible:ring-[color:var(--bo-accent)]/30 focus-visible:outline-none active:scale-[0.94] disabled:cursor-not-allowed disabled:opacity-60";

// Square, borderless control for toolbar and chrome actions. The label is required because the
// icon alone gives screen readers nothing; it is also the tooltip unless a title (for example one
// naming a keyboard shortcut) overrides it.
export function IconButton({
  label,
  title = label,
  children,
  className,
  type = "button",
  ...props
}: Omit<ComponentProps<"button">, "aria-label" | "children"> & {
  label: string;
  children: ReactNode;
}) {
  return (
    <button
      type={type}
      aria-label={label}
      title={title}
      className={cn(ICON_BUTTON, className)}
      {...props}
    >
      {children}
    </button>
  );
}

// IconButton's navigation counterpart, for chrome that opens a page rather than acting in place.
export function IconButtonLink({
  label,
  title = label,
  children,
  className,
  ...props
}: Omit<ComponentProps<typeof Link>, "aria-label" | "children"> & {
  label: string;
  children: ReactNode;
}) {
  return (
    <Link aria-label={label} title={title} className={cn(ICON_BUTTON, className)} {...props}>
      {children}
    </Link>
  );
}
