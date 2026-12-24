export type Json = null | boolean | number | string | readonly Json[] | JsonObject;
export interface JsonObject {
  readonly [key: string]: Json;
}

/** What the visitor's browser sent. The Runtime verifies it. */
export interface Credentials {
  readonly cookie?: string | undefined;
  readonly guest?: string | undefined;
}

export interface ModuleCall {
  readonly module: string;
  readonly operation: string;
  readonly input: Json;
  readonly credentials?: Credentials | undefined;
}

/** The site's only connection to the Runtime. */
export interface ModuleBinding {
  invoke(call: ModuleCall): Promise<Json>;
  /** Passes on a whole request, such as an upload or a file. */
  request(module: string, request: Request, credentials?: Credentials): Promise<Response>;
}

/** The Runtime's only way to run the site's own code, such as `schedule:weekly-report`. */
export interface SiteCall {
  readonly handler: string;
  readonly input: Json;
  /** The release that must answer. The Site Worker refuses a call meant for another one. */
  readonly release?: string | undefined;
}
