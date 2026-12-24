import type { Route } from "./+types/robots";

/**
 * Lets crawlers everywhere and names the sitemap. Cloudflare puts its content signals in front of
 * this file.
 */
export function loader({ request }: Route.LoaderArgs) {
  const { origin } = new URL(request.url);
  return new Response(`User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`, {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  });
}
