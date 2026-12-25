/**
 * What opened a dialog can be gone when it closes, such as the row that it deleted. The page gets
 * the focus then, so that a keyboard doesn't start again at the top.
 */
export function focusPageIfLost() {
  setTimeout(() => {
    if (document.activeElement !== document.body) return;
    document.querySelector("main")?.focus({ preventScroll: true });
  });
}
