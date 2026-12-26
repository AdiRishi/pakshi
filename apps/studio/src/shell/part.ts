import { lazyRouteComponent } from "@tanstack/react-router";

/** A part of Studio in a file of its own didn't arrive: no connection, or a newer Studio has others. */
export class PartMissing extends Error {}

export async function loadPart<Part>(load: () => Promise<Part>) {
  try {
    return await load();
  } catch (cause) {
    throw new PartMissing("A part of Studio didn't load.", { cause });
  }
}

/** The page of a route, in a file that loads when somebody opens it. */
export const lazyPage: typeof lazyRouteComponent = (load, name) =>
  lazyRouteComponent(() => loadPart(load), name);
