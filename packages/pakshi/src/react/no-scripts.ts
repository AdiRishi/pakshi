import { leaveScriptsOut } from "#form-page";

/**
 * Write it in `src/routes/__root.tsx` in place of `<Scripts />`, for a page that sends no JavaScript to
 * the browser. Links, `<Form>` and server functions in a loader work. Event handlers and state don't.
 */
export function NoScripts() {
  leaveScriptsOut();
  return null;
}
