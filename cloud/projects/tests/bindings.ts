import { packRuntime } from "@repo/cloud-contract/runtime";
import { type EngineSettings, type OwnRuntime } from "@repo/cloud-projects";
import type { RuntimeBuild } from "@repo/deploy/shared";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** The engine's two bindings, as far as it uses them. */
export type Bindings = Pick<EngineSettings, "builds" | "directory">;

const host = "bindings.test";
/** For `passOn`. */
export const bindingsDomain = host;

/** A page of a list, as text for another process. */
const Listed = Schema.Struct({
  cursor: Schema.NullOr(Schema.String),
  delimitedPrefixes: Schema.Array(Schema.String),
  objects: Schema.Array(
    Schema.Struct({
      key: Schema.String,
      size: Schema.Int,
      uploaded: Schema.DateFromString,
    }),
  ),
});
const Names = Schema.Array(Schema.Struct({ name: Schema.String }));

/** What somebody puts into the bucket. */
export const bytesOf = async (body: Parameters<Bindings["builds"]["put"]>[1]) =>
  new Uint8Array(body instanceof Uint8Array ? body : await new Response(body).arrayBuffer());

/**
 * Bindings for a program that has none, such as one on this computer. Each use of them is a request
 * of `fetch`, which `answerBindings` answers somewhere else. So a test can also stop a program there.
 */
export function bindingsOver(fetch: typeof globalThis.fetch): Bindings {
  const ask = async (
    path: string,
    asked: { readonly [name: string]: string },
    init: RequestInit = {},
  ) => {
    const url = `https://${host}/${path}?${new URLSearchParams({ ...asked })}`;
    const answer = await fetch(url, init);
    if (answer.status >= 500) throw new Error(await answer.text());
    return answer;
  };
  return {
    builds: {
      get: async (key) => {
        const answer = await ask("builds", { key });
        if (answer.status === 404) return null;
        return { etag: answer.headers.get("ETag") ?? "", arrayBuffer: () => answer.arrayBuffer() };
      },
      put: async (key, given, { onlyIf = {}, sha256 } = {}) => {
        const body = await bytesOf(given);
        const asked = { key, ...onlyIf, ...(sha256 && { sha256 }) };
        const { status } = await ask("builds", { ...asked }, { method: "PUT", body });
        return status === 412 ? null : {};
      },
      delete: async (key) => {
        await ask("builds", { key }, { method: "DELETE" });
      },
      list: async (options) => {
        const answer = await ask("builds/list", { ...options });
        const { cursor, ...page } = await Schema.decodeUnknownPromise(Listed)(await answer.json());
        return cursor === null
          ? { ...page, truncated: false }
          : { ...page, truncated: true, cursor };
      },
    },
    directory: {
      put: async (key, body) => {
        await ask("directory", { key }, { method: "PUT", body });
      },
      delete: async (key) => {
        await ask("directory", { key }, { method: "DELETE" });
      },
      list: async ({ prefix }) => {
        const answer = await ask("directory/list", { prefix });
        const keys = await Schema.decodeUnknownPromise(Names)(await answer.json());
        return { keys, list_complete: true };
      },
    },
  };
}

/** Answers what `bindingsOver` asks, with real bindings or with pretend ones. `null` for anything else. */
export async function answerBindings(request: Request, { builds, directory }: Bindings) {
  const { hostname, pathname, searchParams } = new URL(request.url);
  if (hostname !== host) return null;
  const { key = "", ...asked } = Object.fromEntries(searchParams);
  switch (`${request.method} ${pathname}`) {
    case "GET /builds": {
      const found = await builds.get(key);
      return found
        ? new Response(await found.arrayBuffer(), { headers: { ETag: found.etag } })
        : new Response(null, { status: 404 });
    }
    case "PUT /builds": {
      const { sha256, ...onlyIf } = asked;
      const written = await builds.put(key, new Uint8Array(await request.arrayBuffer()), {
        onlyIf,
        ...(sha256 && { sha256 }),
      });
      return new Response(null, { status: written ? 200 : 412 });
    }
    case "DELETE /builds":
      await builds.delete(key);
      return new Response();
    case "GET /builds/list": {
      const {
        objects,
        delimitedPrefixes,
        cursor = null,
      } = await builds.list({ prefix: "", ...asked });
      const page = { cursor, delimitedPrefixes, objects };
      return Response.json(Schema.encodeSync(Listed)(page));
    }
    case "PUT /directory":
      await directory.put(key, await request.text());
      return new Response();
    case "DELETE /directory":
      await directory.delete(key);
      return new Response();
    default:
      return Response.json((await directory.list({ prefix: asked["prefix"] ?? "" })).keys);
  }
}

/** What an engine has as its own files. */
export const bringAlong =
  (build: RuntimeBuild): OwnRuntime =>
  async (part) => {
    const files = { version: build.version, ...(await Effect.runPromise(packRuntime(build))) };
    return new TextEncoder().encode(files[part]);
  };
