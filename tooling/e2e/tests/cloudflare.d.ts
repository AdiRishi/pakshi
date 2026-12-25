declare module "cloudflare:workers" {
  /** What `packages/local` binds to the Worker in which a site's tests run, as far as they use it. */
  export const env: {
    readonly RUNTIME: { readonly fetch: (request: Request) => Promise<Response> };
  };
}
