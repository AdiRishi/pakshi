import { createAgent, registerTools } from "@ui-sdk/react/agent";

let bridge: ReturnType<typeof createAgent> | undefined;

/**
 * What an agent in the browser can see and do on this page. Whatever carries a mark of `needsPerson`
 * is refused, because only the person themselves can press it.
 */
export const pageAgent = () => (bridge ??= createAgent());

/** Offers the page to the browser's own agent, and gives back how to stop that. */
export const offerToBrowser = () =>
  registerTools(pageAgent(), { allow: ({ confirm }) => !confirm });
