declare module "cloudflare:workers" {
  /** As far as Pakshi uses it. */
  export abstract class WorkflowEntrypoint<Env> {
    protected env: Env;
    constructor(context: never, env: Env);
  }
}

declare namespace NodeJS {
  interface ProcessEnv {
    readonly NODE_ENV?: string;
  }
}
