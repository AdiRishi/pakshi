export function focusPageIfLost(trigger?: Element | null) {
  setTimeout(() => {
    // A disabled page button can lose focus while the next rows are still loading.
    if (trigger?.isConnected || document.activeElement !== document.body) return;
    document.querySelector("main")?.focus({ preventScroll: true });
  });
}
