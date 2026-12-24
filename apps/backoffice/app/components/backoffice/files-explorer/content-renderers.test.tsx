import { assert, describe, test } from "vitest";

import { renderToStaticMarkup } from "react-dom/server";

import { resolveFilesContentRenderer, type FilesContentPreview } from "./content-renderers";

describe("files content rendering", () => {
  test("uses the first allowed metadata image source", () => {
    const preview = createImagePreview({
      previewUrl: "https://images.example.com/unsafe.png",
      src: "/previews/safe.png",
    });

    const renderer = resolveFilesContentRenderer(preview);
    assert(renderer);
    const markup = renderToStaticMarkup(renderer.render(preview));

    assert(markup.includes('src="/previews/safe.png"'));
  });

  test("falls back to SVG text when metadata sources are unsafe", () => {
    const preview: FilesContentPreview = {
      ...createImagePreview({ previewUrl: "javascript:alert(1)" }),
      contentType: "image/svg+xml",
      textContent: "<svg></svg>",
    };

    const renderer = resolveFilesContentRenderer(preview);
    assert(renderer);
    const markup = renderToStaticMarkup(renderer.render(preview));

    assert(markup.includes("data:image/svg+xml;charset=utf-8"));
    assert(!markup.includes("javascript:"));
  });
});

function createImagePreview(metadata: Record<string, unknown>): FilesContentPreview {
  return {
    title: "Preview",
    contentType: "image/png",
    metadata,
    textContent: null,
    inlineHref: null,
    workflowRouting: { status: "unavailable" },
    pageHref: null,
  };
}
