// For the code that the Vite plugin gives to the browser in place of a file with queries and actions.
// A site never imports it.
export { withHeads } from "./page/heads-in-browser.ts";
export { action, query } from "./page/in-browser.ts";
