// For the code that the Vite plugin gives to the browser in place of a file with queries and actions.
// A site never imports it.
export { action, query } from "./page/in-browser.ts";
export { prepareRouter } from "./page/router-in-browser.ts";
