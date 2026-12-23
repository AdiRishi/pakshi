export type Json = null | boolean | number | string | readonly Json[] | JsonObject;
export interface JsonObject {
  readonly [key: string]: Json;
}

export interface ModuleRequest {
  readonly name: string;
  readonly version: string;
  readonly method: string;
  readonly input: Json;
  readonly cookie?: string | undefined;
  readonly guest?: string | undefined;
}

export interface ModuleBinding {
  invoke(request: ModuleRequest): Promise<Json>;
}
