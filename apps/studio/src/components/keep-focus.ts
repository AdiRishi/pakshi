/**
 * A ref for whatever a refresh can take off the page, such as a row or its button. Its cleanup
 * runs while the element is still there, so the focus moves to the page before it would be lost.
 */
export const keepFocus = (element: HTMLElement | null) => () => {
  if (element?.contains(document.activeElement)) document.getElementById("content")?.focus();
};
