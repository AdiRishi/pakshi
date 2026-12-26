/**
 * Who asks. Cloudflare only lets the one who deploys a binding set its `props`, so nobody gets
 * through a door from outside.
 */
export type Door =
  | {
      /** The calls of the site's code, and everything under `/pakshi/` that a visitor asks for. */
      readonly door: "site";
      /** The release that the site was built as. Local development has none, and gets the live one. */
      readonly release?: number;
    }
  | {
      /** The same for a build that visitors don't get. It has their data, and changes nothing. */
      readonly door: "preview";
      readonly release: number;
    }
  /** Whoever has the queue and the clock: this Worker itself, or Pakshi Cloud for all projects. */
  | { readonly door: "platform" }
  /** The Runtime's own address, where staff work and a deployment reaches it. */
  | { readonly door?: undefined };

/** Says the door to the site's object. Only this Worker reaches the object, so nobody else sets it. */
export const doorHeader = "Pakshi-Door";

/**
 * Says that this call may have been done already, because the site's object started again in the
 * middle of it. The Runtime then only does what changes nothing.
 */
export const againHeader = "Pakshi-Again";
