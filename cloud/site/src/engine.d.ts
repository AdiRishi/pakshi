declare module "cloudflare:workers" {
  export const env: {
    /** The Worker of `cloud/engine`, from `services` in pakshi.json. */
    readonly ENGINE: import("@repo/cloud-projects").Engine;
  };
}
