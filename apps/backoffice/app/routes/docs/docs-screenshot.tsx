// The docs' screenshots, in content/docs/screenshots, shared by every language: the apps they show
// are in English.
const SCREENSHOTS = import.meta.glob<string>("../../../content/docs/screenshots/*.png", {
  eager: true,
  query: "?url",
  import: "default",
});

/**
 * A screenshot in the docs, by its file name in content/docs/screenshots. The screenshots are taken
 * on a 2x screen, so `width` is half the image's pixel width: shown at it, the screenshot's text is
 * the size it was on screen, and a narrow one, such as a sidebar, is not stretched across the page.
 */
export function DocsScreenshot({ file, alt, width }: { file: string; alt: string; width: number }) {
  const src = SCREENSHOTS[`../../../content/docs/screenshots/${file}`];
  if (src === undefined) {
    throw new Error(`The docs have no screenshot ${file}.`);
  }
  return <img src={src} alt={alt} width={width} loading="lazy" className="docs-screenshot" />;
}
