import type { access } from "@repo/access/contract";
import { accessModule, accessServiceLayer } from "@repo/access/runtime";
import type { accounts } from "@repo/accounts/contract";
import { accountsModule, Auth, signedInLayer } from "@repo/accounts/runtime";
import {
  type CollectionDefinition,
  type FieldDefinition,
  type Fields,
  permissionsIn,
  type SiteDefinition,
  siteFormat,
} from "@repo/definition";
import { formInputs } from "@repo/definition/wire";
import type { Email } from "@repo/email";
import { pretendEmail } from "@repo/email/pretend";
import { Files } from "@repo/files";
import { filesLayer, filesModule } from "@repo/files/runtime";
import type { InputOf, OperationsOf } from "@repo/module/contract";
import {
  ask,
  Bucket,
  CodesADay,
  Settings,
  Database,
  type Module,
  type Modules,
  type SiteStorage,
  type Staff,
  type Studio,
  type Visitor,
} from "@repo/module/runtime";
import { staffLayer } from "@repo/staff/runtime";
import { openModules } from "@repo/testing/modules";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import type { ImportCall } from "../src/contract/importing.ts";
import {
  type Change,
  type DataCall,
  type DataInput,
  records,
  type Row,
} from "../src/contract/index.ts";
import type { DataStaffCall } from "../src/contract/staff.ts";
import { Collections } from "../src/index.ts";
import { checkReleaseData, dataModule, formRoutes, importModule } from "../src/runtime.ts";

export const collection = (
  made: CollectionDefinition["made"],
  fields: Fields,
  options: Omit<CollectionDefinition, "made" | "fields"> = {},
): CollectionDefinition => ({ made, fields, ...options });
export const text: FieldDefinition = { kind: "text" };

export const siteOf = (
  collections: SiteDefinition["collections"],
  options: Partial<SiteDefinition> = {},
): SiteDefinition => ({
  format: siteFormat,
  name: "A site",
  timeZone: "Asia/Kolkata",
  languages: ["en"],
  accounts: { join: "app", signInWith: [], fields: {} },
  collections,
  pages: { signIn: "/sign-in" },
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
  ...options,
});

declare global {
  namespace Cloudflare {
    interface Env {
      FILES: R2Bucket;
    }
  }
}

export const photo = (name: string) =>
  new File(
    [
      Uint8Array.fromBase64(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACAQAAAACx+ouKAAAADElEQVQI12NoYGgAAAIEAQEcETK/AAAAAElFTkSuQmCC",
      ),
    ],
    name,
    { type: "image/png" },
  );

export const imageOf = Schema.decodeUnknownSync(
  Schema.Struct({ $image: Schema.Struct({ id: Schema.String }) }),
);
export const linkOf = Schema.decodeUnknownSync(
  Schema.Struct({ $link: Schema.Struct({ token: Schema.String }) }),
);

const secret = Redacted.make("test site");

/** The tests of this module send no emails. `apps/runtime` tests them. */
const noEmails = pretendEmail(() => {
  throw new Error("This site sends no emails.");
});

export interface Asker {
  readonly actor?: "visitor";
  readonly staff?: Staff | null;
  readonly visitor?: Visitor | null;
  readonly files?: readonly File[];
  readonly release?: number;
}
export const signedInAs = (session: string | null): Asker => ({
  actor: "visitor",
  staff: null,
  visitor: { session, guest: null, preview: null, address: null },
});

export async function openSite(
  first: SiteDefinition,
  storage?: (real: SiteStorage) => SiteStorage,
  /** Hears what the module tells others. */
  others: readonly Module<Database | Modules | Email | Studio>[] = [],
  options: Pick<Parameters<typeof openModules>[0], "site" | "onFailedJob"> = {},
) {
  const clock = { now: Date.parse("2027-01-01T00:00:00Z") };
  const site = await openModules({
    clock,
    ...options,
    ...(storage && { storage }),
    definition: first,
    activateWith: checkReleaseData,
    modules: [filesModule, accountsModule, dataModule, accessModule, importModule, ...others],
    layer: (storage) =>
      Layer.merge(Collections.layer, accessServiceLayer).pipe(
        Layer.provideMerge(Layer.merge(signedInLayer, Auth.layer({ storage, secret }))),
        Layer.provideMerge(
          Layer.mergeAll(
            filesLayer({ bucket: env.FILES, secret }),
            noEmails,
            staffLayer({ storage, secret }),
            Settings.layer({}),
            Layer.succeed(Bucket, env.FILES),
            Layer.succeed(CodesADay, { most: null }),
          ),
        ),
      ),
    caller: {
      staff: {
        id: "asha",
        name: "Asha",
        email: "asha@example.com",
        permissions: [...permissionsIn(first).keys()],
        hasAuthenticator: false,
        passedSecondStep: false,
        language: "en",
      },
    },
  });
  const { queue, during, prepare: prepareRelease, activate, release, runJob, settle, rows } = site;
  const call = site.asking<DataCall>();
  const people = site.asking<OperationsOf<typeof accounts | typeof access>>({ staff: null });
  const reading = { language: null, include: [], withPrivate: false };
  type Listing = Partial<DataInput<"data.list">>;

  const write = async (changes: DataInput<"data.write">["changes"], asker?: Asker) =>
    readRows(await call("data.write", { changes }, asker));
  const one = async (change: Change, asker?: Asker) => {
    const [saved] = await write([change], asker);
    if (!saved) throw new Error("The write returned nothing.");
    return saved;
  };

  return {
    clock,
    queue,
    events: site.events,
    people,
    account: async (id: string) =>
      (
        await people("accounts.sync", {
          id,
          name: id,
          email: `${id}@home.example`,
          emailVerified: true,
        })
      ).id,
    saveImage: (name: string) =>
      during(Files.use((files) => files.save(photo(name), { image: true }))),
    usersOf: (id: string) => during(Files.use((files) => files.usersOf([id]))),
    file: async (id: string) =>
      (await during(Files.use((files) => files.describe([id], { private: true })))).get(id),
    submit: async (
      name: string,
      values: Record<string, string | File>,
      visitor = signedInAs(null),
    ) => {
      const web = HttpRouter.toWebHandler(
        formRoutes.pipe(Layer.provide(Layer.succeedContext(site.context))),
        { disableLogger: true },
      );
      try {
        const body = new FormData();
        body.set(formInputs.waited, "5000");
        for (const [field, value] of Object.entries(values)) body.set(field, value);
        return await site.serve(web.handler)(
          new Request(`https://site.example/pakshi/forms/${name}`, {
            method: "POST",
            headers: { Accept: "application/json" },
            body,
          }),
          visitor,
        );
      } finally {
        await web.dispose();
      }
    },
    during,
    context: site.context,
    serve: site.serve,
    asking: site.asking,
    call,
    staff: site.asking<DataStaffCall>(),
    importing: site.asking<ImportCall>(),
    prepareRelease,
    activate,
    release,
    write,
    create: (collection: string, values: Row, asker?: Asker) =>
      one(creating(collection, values), asker),
    update: (collection: string, id: string, values: Row, condition: Row | null = null) =>
      one({ change: "update", collection, id, values, if: condition }),
    delete: (collection: string, id: string, forever = false) =>
      write([{ change: "delete", collection, id, if: null, forever }]),
    get: async (collection: string, by: Row | string, options: Listing = {}, asker?: Asker) =>
      readRow(
        await call(
          "data.get",
          {
            ...reading,
            collection,
            by: Predicate.isString(by) ? { id: by } : { key: by },
            language: options.language ?? null,
            include: options.include ?? [],
            withPrivate: options.withPrivate ?? false,
            ...(options.fallback && { fallback: options.fallback }),
            ...(options.select && { select: options.select }),
            ...(options.latest && { latest: true }),
            ...(options.currency !== undefined && { currency: options.currency }),
          },
          asker,
        ),
      ),
    /** Of the collection `bookings`. */
    tally: async (options: Partial<DataInput<"data.tally">>, asker?: Asker) =>
      readTallies(
        await call(
          "data.tally",
          {
            collection: "bookings",
            language: null,
            where: {},
            by: [],
            sum: null,
            withPrivate: false,
            ...options,
          },
          asker,
        ),
      ),
    list: async (collection: string, options: Listing = {}, asker?: Asker) =>
      readPage(
        await call(
          "data.list",
          {
            ...reading,
            collection,
            where: {},
            orderBy: [],
            limit: 100,
            cursor: null,
            ...options,
          },
          asker,
        ),
      ),
    count: (collection: string, options: Partial<DataInput<"data.count">> = {}, asker?: Asker) =>
      call("data.count", { collection, language: null, where: {}, ...options }, asker),
    /** As a payment does it: files go up first, and then it holds the places. */
    hold: (made: InputOf<typeof records, "prepare">["records"], until: number, by: string) =>
      during(
        Effect.gen(function* () {
          const ready = yield* ask(records, "prepare", { records: made, areTheirs: true });
          yield* ask(records, "hold", { records: ready, until, by });
        }),
      ),
    left: (collection: string, place: Row, asker?: Asker) =>
      call("data.left", { collection, place }, asker),
    leftOf: (collection: string, rule: string, place: Row = {}) =>
      call("data.left", { collection, rule, place }),
    runJob,
    settle,
    rows,
  };
}

const Saved = Schema.StructWithRest(Schema.Struct({ id: Schema.String }), [
  Schema.Record(Schema.String, Schema.Json),
]);
const readRow = Schema.decodeUnknownSync(Schema.NullOr(Saved));
const readRows = Schema.decodeUnknownSync(Schema.Array(Schema.NullOr(Saved)));
const readTallies = Schema.decodeUnknownSync(
  Schema.Array(
    Schema.Struct({
      group: Schema.Record(Schema.String, Schema.Json),
      count: Schema.Int,
      sum: Schema.NullOr(Schema.Json),
    }),
  ),
);
const readPage = Schema.decodeUnknownSync(
  Schema.Struct({
    items: Schema.Array(Saved),
    nextCursor: Schema.NullOr(Schema.String),
    total: Schema.NullOr(Schema.Int),
  }),
);

export const creating = (
  collection: string,
  values: Row,
  id: string = crypto.randomUUID(),
): Change => ({ change: "create", collection, id, values });
