import outfitLatinUrl from "@fontsource-variable/outfit/files/outfit-latin-wght-normal.woff2?url";
import plusJakartaSansLatinUrl from "@fontsource-variable/plus-jakarta-sans/files/plus-jakarta-sans-latin-wght-normal.woff2?url";

// The same files the @font-face rules in theme.css point at, so a preload link fetches the exact
// asset the first paint needs instead of letting the page render in the fallback font and swap later.
// Declared rather than re-exported so the published declarations don't depend on Vite's `?url` types.
export const brandFontLatinUrl: string = plusJakartaSansLatinUrl;
export const headingFontLatinUrl: string = outfitLatinUrl;
