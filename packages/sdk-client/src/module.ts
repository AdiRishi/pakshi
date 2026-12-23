import type { Json, JsonObject, ModuleBinding } from "@repo/protocol";

import type { ClientOptions } from "./index.ts";

export type Invoke = (method: string, input: Json) => Promise<Json>;

interface Selection<Options extends JsonObject> {
  readonly name: string;
  readonly version: string;
  readonly options: Options;
}

interface Definition<Options extends JsonObject, Client extends object> extends Selection<Options> {
  readonly client: (invoke: Invoke) => Client;
}

export interface SiteExtension<
  Options extends JsonObject,
  Client extends object,
> extends Selection<Options> {
  readonly id: "extension";
  client(binding: ModuleBinding, options?: ClientOptions): Client;
}

/** Define a site package. The host supplies the trusted implementation for this name and version. */
export function defineSiteModule<const Options extends JsonObject, Client extends object>(
  definition: Definition<Options, Client>,
): SiteExtension<Options, Client> {
  const { name, version, options } = definition;
  return {
    id: "extension",
    name,
    version,
    options,
    client(binding: ModuleBinding, { cookie, guest }: ClientOptions = {}) {
      return definition.client((method, input) =>
        binding.invoke({ name, version, method, input, cookie, guest }),
      );
    },
  };
}
