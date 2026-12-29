import { authorError } from "@repo/module/site";

/** The files that run right now and may add handlers, by their path. */
const loading = new Set<string>();

/**
 * Pakshi's Vite plugin puts these two around the code of each file in `src/handlers`. In an app, they
 * also stand around all of them, because it can be bundled without Vite.
 */
export const startHandlers = (file: string) => void loading.add(file);
export const endHandlers = (file: string) => void loading.delete(file);

/** Anywhere else, a handler is only there if something happens to load its file in time. */
export function refuseElsewhere(method: string) {
  if (!loading.size)
    throw authorError(
      `site.${method} only works at the top of a file in src/handlers. Pakshi loads every file there when the site starts, and no other. Move this handler into one.`,
    );
}
