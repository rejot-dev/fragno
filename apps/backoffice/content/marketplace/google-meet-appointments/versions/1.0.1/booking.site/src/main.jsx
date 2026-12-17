// The booking page: shown on its own, or in a website's popup.
import { createRoot } from "react-dom/client";

import { BookingPage } from "./booking-page.jsx";

// Always light, as Leyway's public pages are, so the page matches the light websites that show it
// in a popup.
document.documentElement.style.colorScheme = "light";

const root = document.getElementById("root");
if (root === null) {
  throw new Error("The page has no #root.");
}
createRoot(root).render(<BookingPage embedded={window.parent !== window} />);
