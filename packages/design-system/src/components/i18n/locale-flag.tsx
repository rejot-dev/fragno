import type { Locale } from "./locale";

/**
 * A language's flag as a flat, round icon: the United Kingdom's for English, the Netherlands' for
 * Dutch. Icons rather than replicas, so the Union Jack keeps only its crosses, centered; its offset
 * red diagonals blur into noise at this size.
 */
export function LocaleFlag({ locale }: { locale: Locale }) {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 20 20"
      shapeRendering={locale === "nl" ? "crispEdges" : undefined}
      className="size-[20px] shrink-0 rounded-full"
    >
      {locale === "en" ? (
        <>
          <rect width="20" height="20" fill="#012169" />
          <path d="M0,0 L20,20 M20,0 L0,20" stroke="#fff" strokeWidth="4" />
          <path d="M0,0 L20,20 M20,0 L0,20" stroke="#C8102E" strokeWidth="1.5" />
          <path d="M10,0 v20 M0,10 h20" stroke="#fff" strokeWidth="6" />
          <path d="M10,0 v20 M0,10 h20" stroke="#C8102E" strokeWidth="3.5" />
        </>
      ) : (
        <>
          <rect width="20" height="20" fill="#fff" />
          <rect width="20" height="6.67" fill="#AE1C28" />
          <rect y="13.33" width="20" height="6.67" fill="#21468B" />
        </>
      )}
      {/* A hairline edge, so the Dutch white band keeps its circle on the white menu. */}
      <circle
        cx="10"
        cy="10"
        r="9.75"
        fill="none"
        stroke="rgb(0 0 0 / 0.12)"
        strokeWidth="0.5"
        shapeRendering="geometricPrecision"
      />
    </svg>
  );
}
