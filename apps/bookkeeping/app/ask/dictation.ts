import { requireBooks } from "../books/books.server";
import type { Route } from "./+types/dictation";
import { booksDictationStreamUrl } from "./ask.server";

/** Where the chat's microphone streams now; the URL opens the stream within a minute. */
export async function loader({ request, params }: Route.LoaderArgs) {
  const context = await requireBooks(request, params);
  const url = await booksDictationStreamUrl(request, context);
  const headers = { "Cache-Control": "private, no-store" };
  if (url === null) {
    return Response.json(
      { message: "Backoffice does not let you dictate here." },
      { status: 403, headers },
    );
  }
  return Response.json({ url }, { headers });
}
