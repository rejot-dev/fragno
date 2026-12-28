import { LeywayBlogPostImage, type LeywayBlogPostImageText } from "./leyway-blog-post-image";

// Framed as a page, unpadded, so the image starts at the frame's corner and screenshots as is, at
// a device scale factor of 2. The title and date are text controls; the stories hold the newest
// post's, one per language, each exported into the site's public/og/blog as <slug>.<language>.png.
export default {
  title: "Brand/Blog post image",
  tags: ["stable"],
  parameters: { frame: "page" },
};

const render = (text: LeywayBlogPostImageText) => <LeywayBlogPostImage {...text} />;

export const English = {
  args: {
    title: "People want AI at work. Organizations should provide it.",
    date: "28 December 2026",
  },
  render,
};

// The Dutch title runs a line longer, as Dutch titles tend to.
export const Dutch = {
  args: {
    title: "Mensen willen met AI werken. Organisaties moeten dat mogelijk maken.",
    date: "28 december 2026",
  },
  render,
};
