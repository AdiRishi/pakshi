import type { RecordsApi } from "@repo/records/types";

export interface ClientOptions {
  readonly guest?: string | undefined;
  readonly cookie?: string | undefined;
  readonly createIfAbsent?: RecordsApi["recordCreateIfAbsent"] | undefined;
}

interface SiteModule<Binding> {
  readonly id: string;
  readonly client: (binding: Binding, options?: ClientOptions) => object;
}

export interface SiteConfig<Binding = never> {
  readonly modules: Readonly<Record<string, SiteModule<Binding>>>;
}

export type Client<Config extends SiteConfig> = {
  readonly [Name in keyof Config["modules"]]: ReturnType<Config["modules"][Name]["client"]>;
};

// Infer from all client parameters at once so the binding must satisfy every module.
export type RuntimeBinding<Config extends SiteConfig> =
  Config["modules"][keyof Config["modules"]]["client"] extends (binding: infer Binding) => object
    ? Binding
    : never;

export function createClient<Config extends SiteConfig>(
  config: Config,
  binding: RuntimeBinding<Config>,
  options?: ClientOptions,
): Client<Config>;
export function createClient<Binding>(
  config: SiteConfig<Binding>,
  binding: Binding,
  options?: ClientOptions,
) {
  return Object.fromEntries(
    Object.entries(config.modules).map(([name, module]) => [name, module.client(binding, options)]),
  );
}

export { defineSiteModule, type Invoke, type SiteExtension } from "./module.ts";
