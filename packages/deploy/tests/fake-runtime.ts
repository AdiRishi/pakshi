import type { SiteDefinition } from "@repo/definition";
import { SiteDefinitionSchema } from "@repo/definition/schema";
import * as Schema from "effect/Schema";

import { bindingOf, codeOf, type FakeVersion } from "./fake-account.ts";

export interface FakeDatabase {
  readonly name: string;
  readonly releases: SiteDefinition[];
  live: number | null;
  /** The Runtime that made its tables last. */
  preparedBy: string | null;
}

/** What the tests upload as the Runtime. */
export const runtimeCode = (note: string) =>
  Buffer.from(`export class SiteApi {} export default { fetch() {}, queue() {} } // ${note}`);
export const isRuntime = (version: FakeVersion) => codeOf(version).includes("class SiteApi");

/** The deployment API of the Runtime Worker, with one rule of a payments module. */
export async function fakeRuntime(
  version: FakeVersion,
  database: FakeDatabase | undefined,
  request: Request,
) {
  const token = bindingOf(version, "DEPLOY_TOKEN")?.text;
  if (request.headers.get("authorization") !== `Bearer ${token}`)
    return new Response("Not found", { status: 404 });
  if (!database) return new Response("The database is gone.", { status: 500 });
  const own = bindingOf(version, "PAKSHI_VERSION")?.text ?? null;
  const refuse = (refused: string) => Response.json({ refused }, { status: 422 });
  switch (new URL(request.url).pathname) {
    case "/deploy/status":
      return Response.json({ version: own, live: database.live });
    case "/deploy/prepare": {
      const definition = await Schema.decodeUnknownPromise(SiteDefinitionSchema)(
        await request.json(),
      );
      if (definition.payments && !bindingOf(version, "STRIPE_SECRET_KEY"))
        return refuse(
          "STRIPE_SECRET_KEY has no value. Set it with: pakshi secret set STRIPE_SECRET_KEY",
        );
      database.preparedBy = own;
      return Response.json({ release: database.releases.push(definition) });
    }
    case "/deploy/activate": {
      const { release } = await Schema.decodeUnknownPromise(Schema.Struct({ release: Schema.Int }))(
        await request.json(),
      );
      if (release > database.releases.length) return refuse(`There is no release ${release}.`);
      database.live = release;
      return Response.json({ live: release });
    }
    default:
      return new Response("Not found", { status: 404 });
  }
}
