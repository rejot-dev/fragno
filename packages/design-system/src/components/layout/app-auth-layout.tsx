import type { CSSProperties, ReactNode } from "react";

import { Surface } from "./surface";

/** The app a sign-in page speaks for. */
export type AppAuthBrand = {
  name: string;
  logoUrl: string;
  accentColor: string;
  homeUrl: string;
  supportUrl: string;
};

/**
 * A sign-in page in an app's name: its logo, name, and color, a single card, and a quiet "Secured by
 * Leyway" footer. People an app sends here may not know Backoffice, so nothing else names it. The
 * accent replaces the theme's call-to-action color, so `solid` buttons and links take it; --bo-cta-*
 * is set only here, so `solid` stays the raised surface everywhere else.
 */
export function AppAuthLayout({
  brand,
  title,
  description,
  children,
}: {
  brand: AppAuthBrand;
  title: string;
  description: ReactNode;
  children: ReactNode;
}) {
  const accent = {
    "--bo-accent": brand.accentColor,
    "--bo-btn-bg": brand.accentColor,
    "--bo-btn-bg-hover": `color-mix(in srgb, ${brand.accentColor} 82%, black)`,
    "--bo-btn-fg": "#ffffff",
    "--bo-cta-bg": brand.accentColor,
    "--bo-cta-bg-hover": `color-mix(in srgb, ${brand.accentColor} 82%, black)`,
    "--bo-cta-fg": "#ffffff",
  } as CSSProperties;
  return (
    <div
      data-backoffice-root
      style={accent}
      className="flex min-h-screen flex-col items-center bg-[var(--bo-bg)] px-space-150 py-space-400 text-[var(--bo-fg)] sm:py-space-600"
    >
      <a
        href={brand.homeUrl}
        className="flex items-center gap-space-100 rounded-[4px] no-underline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[var(--bo-accent)]"
      >
        <img src={brand.logoUrl} alt="" width={40} height={40} className="size-10 rounded-[8px]" />
        <span className="text-xl font-semibold text-[var(--bo-fg)]">{brand.name}</span>
      </a>
      <main className="mt-space-300 w-full max-w-sm">
        <Surface variant="screen" element="section" className="p-space-200 sm:p-space-300">
          <h1 className="text-2xl font-semibold text-balance">{title}</h1>
          <div className="mt-space-100 text-sm leading-6 text-pretty text-[var(--bo-muted)]">
            {description}
          </div>
          <div className="mt-space-200">{children}</div>
        </Surface>
      </main>
      <footer className="mt-space-200 flex w-full max-w-sm flex-wrap items-center justify-between gap-space-100 text-xs text-[var(--bo-muted)]">
        <a
          href={brand.supportUrl}
          className="text-[var(--bo-accent-text)] underline-offset-4 hover:underline"
        >
          Need help?
        </a>
        <span>Secured by Leyway</span>
      </footer>
    </div>
  );
}
