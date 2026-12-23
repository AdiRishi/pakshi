import type { KeyboardEvent } from "react";

/** Moves between the links of a list marked `data-rows` with the up and down arrows. */
export function moveRowFocus(event: KeyboardEvent<HTMLAnchorElement>) {
  if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
  event.preventDefault();
  const links = [...(event.currentTarget.closest("[data-rows]")?.querySelectorAll("a") ?? [])];
  links[links.indexOf(event.currentTarget) + (event.key === "ArrowDown" ? 1 : -1)]?.focus();
}
