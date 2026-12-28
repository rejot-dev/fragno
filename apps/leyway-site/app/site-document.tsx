import "./site-document.css";

import { Link } from "react-router";
import rehypeSlug from "rehype-slug";
import { type Components, type CustomRenderer, defaultRehypePlugins, Streamdown } from "streamdown";

// Slugs come last, after Streamdown's sanitizer, which would otherwise prefix every heading id.
const rehypePlugins = [...Object.values(defaultRehypePlugins), rehypeSlug];

const components: Components = {
  // Streamdown opens every link in a new tab behind a confirmation dialog, which suits model output
  // but not our own pages linking to each other.
  a: ({ href, children }) =>
    href?.startsWith("/") ? <Link to={href}>{children}</Link> : <a href={href}>{children}</a>,
  // A section's heading links to itself, so a reader can copy the address of the section they are
  // reading. The title above them is the page itself, which already has an address.
  h2: ({ id, children }) => (
    <h2 id={id}>
      <a className="site-document-heading-link" href={`#${id}`}>
        {children}
      </a>
    </h2>
  ),
  h3: ({ id, children }) => (
    <h3 id={id}>
      <a className="site-document-heading-link" href={`#${id}`}>
        {children}
      </a>
    </h3>
  ),
};

/**
 * Markdown we wrote, set as one of the site's long-form pages: the legal documents and the blog's
 * posts. Headings get ids and link to themselves, so a section can be linked to. `renderers` draw the code blocks of
 * their language as something else, such as the blog's figures.
 */
export function SiteDocumentMarkdown({
  markdown,
  renderers,
}: {
  markdown: string;
  renderers: CustomRenderer[];
}) {
  return (
    <Streamdown
      mode="static"
      controls={false}
      rehypePlugins={rehypePlugins}
      components={components}
      plugins={{ renderers }}
    >
      {markdown}
    </Streamdown>
  );
}
