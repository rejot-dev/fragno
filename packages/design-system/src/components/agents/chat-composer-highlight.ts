/**
 * Calls the reader to the composer inside `container`, such as after a button that says to write
 * there: focuses its input, where it has one, and highlights it briefly. Highlighting it again
 * restarts the highlight.
 */
export function highlightChatComposer(container: HTMLElement) {
  const composer = container.querySelector<HTMLElement>("[data-chat-composer]");
  if (composer === null) {
    return;
  }
  composer.querySelector("textarea")?.focus({ preventScroll: true });
  composer.removeAttribute("data-highlighted");
  // Reading the layout between removing and setting the attribute restarts its animation.
  void composer.offsetWidth;
  composer.setAttribute("data-highlighted", "");
  composer.addEventListener(
    "animationend",
    () => {
      composer.removeAttribute("data-highlighted");
    },
    { once: true },
  );
}
