/**
 * Remembers where somebody is on the page, and brings the focus back there. A button that is off for a
 * moment loses it, and so does one that goes away with its row. Then the nearest part of the page that is
 * still there gets it, because somebody without a mouse would begin at the top.
 */
export function rememberPlace(element: Element | null) {
  const around: Element[] = [];
  for (let one = element; one && one !== document.body; one = one.parentElement) around.push(one);
  /** A button takes no focus while it is off, and the new data of the page can take a moment more. */
  const goBack = (tries = 60) => {
    if (document.activeElement !== document.body) return;
    const here = around.find(({ isConnected }) => isConnected);
    if (!(here instanceof HTMLElement)) return;
    if (here.tabIndex < 0) here.tabIndex = -1;
    here.focus({ preventScroll: true });
    if (tries > 0) requestAnimationFrame(() => goBack(tries - 1));
  };
  return () => goBack();
}
