import rehypeSlug from "rehype-slug";
import remarkGfm from "remark-gfm";
import type { Plugin } from "vite";

import mdx from "@mdx-js/rollup";
import rehypeShiki, { type RehypeShikiOptions } from "@shikijs/rehype";

/**
 * Compiles the docs pages in this package's content from MDX, so their prose can place previews of
 * the app between paragraphs. Every app that renders the docs adds it to its Vite config, before
 * React Router's plugin, which reads the compiled module.
 *
 * Code blocks are highlighted here, at build time, so a page ships colored spans rather than a
 * highlighter. Each span carries both themes' colors as variables, and the docs page's stylesheet
 * picks one by the page's theme. A block's language and its `title="…"` meta reach the docs' `pre`
 * component as data attributes.
 */
export function docsMdxPlugin(): Plugin {
  return {
    enforce: "pre",
    ...mdx({
      include: /leyway-docs\/content\/.*\.mdx$/,
      remarkPlugins: [remarkGfm],
      rehypePlugins: [
        rehypeSlug,
        [
          rehypeShiki,
          {
            themes: { light: "github-light", dark: "github-dark" },
            defaultColor: false,
            parseMetaString: (meta) => ({ title: /title="([^"]*)"/.exec(meta)?.[1] }),
            transformers: [
              {
                pre(node) {
                  node.properties["data-language"] = this.options.lang;
                  const title = this.options.meta?.title;
                  if (typeof title === "string") {
                    node.properties["data-title"] = title;
                  }
                },
              },
            ],
          } satisfies RehypeShikiOptions,
        ],
      ],
    }),
  };
}
