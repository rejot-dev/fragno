// The booking page: shown on its own, or in a website's popup, which it asks to close.
import { createRoot } from "react-dom/client";

import { BookingPage } from "./booking-page.jsx";

// The design system's dark theme follows the visitor's system, as the page has no menu for it.
const dark = window.matchMedia("(prefers-color-scheme: dark)");
const applyTheme = () => {
  document.documentElement.classList.toggle("dark", dark.matches);
  document.documentElement.style.colorScheme = dark.matches ? "dark" : "light";
};
applyTheme();
dark.addEventListener("change", applyTheme);

const root = document.getElementById("root");
if (root === null) {
  throw new Error("The page has no #root.");
}
createRoot(root).render(<BookingPage embedded={window.parent !== window} />);
