import type { Credentials, Json, JsonObject, ModuleBinding } from "@repo/protocol";

export type { Credentials, ModuleBinding } from "@repo/protocol";

/** One module's private line to its own implementation in the Runtime. */
export interface Connection {
  /**
   * Sends JSON. A date becomes ISO 8601 text and an `undefined` property is left out.
   * `Output` is what the Runtime half declares, and the Runtime checks both directions.
   */
  // oxlint-disable-next-line anti-slop/no-object-parameters -- An interface is not assignable to JSON, and a module's own input types are often interfaces.
  readonly invoke: <Output = Json>(operation: string, input: Json | object) => Promise<Output>;
  /** Passes on a whole request, such as an upload. The path belongs to the module. */
  readonly request: (request: Request) => Promise<Response>;
}

export interface SiteModule<Client extends object = object> {
  /** Permanent. The key in `modules` only names it in this site's SDK. */
  readonly id: string;
  client(connection: Connection): Client;
}

/** A module with its settings for one site. */
export interface ModuleSelection<Options extends JsonObject, Client extends object> {
  readonly id: string;
  /** The package or file that implements the module in the Runtime. */
  readonly runtime: string;
  readonly options: Options;
  client(connection: Connection): Client;
}

/** Defines the half of a module that sites install. */
export function defineSiteModule<const Options extends JsonObject, Client extends object>(
  definition: ModuleSelection<Options, Client>,
): ModuleSelection<Options, Client> {
  return definition;
}

export function connect(
  binding: ModuleBinding,
  module: string,
  credentials?: Credentials,
): Connection;
export function connect(binding: ModuleBinding, module: string, credentials?: Credentials) {
  return {
    // oxlint-disable-next-line anti-slop/no-object-parameters -- See `Connection.invoke`.
    invoke: async (operation: string, input: Json | object) =>
      binding.invoke({
        module,
        operation,
        input: JSON.parse(JSON.stringify(input)),
        credentials,
      }),
    request: (request: Request) => binding.request(module, request, credentials),
  };
}

/** Reads every page, one at a time. A caller that stops early asks for no more. */
export async function* readAll<Item>(
  readPage: (cursor?: string) => Promise<{
    readonly items: readonly Item[];
    readonly nextCursor: string | null;
  }>,
) {
  let cursor: string | undefined;
  do {
    const { items, nextCursor } = await readPage(cursor);
    yield* items;
    cursor = nextCursor ?? undefined;
  } while (cursor !== undefined);
}

/** The most that one page can hold. */
export const largestPage = 100;
