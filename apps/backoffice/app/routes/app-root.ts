import { redirect } from "react-router";

/**
 * The root of a host the app serves alone, such as app.leyway.com, opens the app. On leyway.com,
 * Leyway's site answers `/` instead, so this never runs there.
 */
export function loader() {
  return redirect("/backoffice");
}
