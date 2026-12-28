import { type SiteDefinition, siteFormat } from "@repo/definition";
import { AddedModules, adopt, attentionModule } from "@repo/kernel";
import type { attention } from "@repo/kernel/contract";
import {
  connect,
  defineModule as defineAddedModule,
  type GivenServices,
  type Module,
} from "@repo/module/added";
import { contract, hook, job, operation, type OperationsOf } from "@repo/module/contract";
import {
  answerTo,
  ask,
  Call,
  Database,
  defineModule,
  doing,
  Jobs,
  Refusal,
  rowsOf,
  tell,
} from "@repo/module/runtime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { expect, it } from "vitest";

import { openModules } from "../../src/modules.ts";

const definition: SiteDefinition = {
  format: siteFormat,
  name: "A library",
  timeZone: "Europe/London",
  languages: ["en"],
  collections: {},
  pages: {},
  secrets: [],
  handlers: { events: [], jobs: [], actions: [], reports: [], workflows: [] },
};

/** One of Pakshi's own. */
const books = contract("books", {
  operations: {
    lend: operation({
      says: "Lends a book.",
      input: { book: Schema.String, to: Schema.String },
      output: Schema.Void,
    }),
    lose: operation({
      says: "Takes a book away.",
      input: { book: Schema.String },
      output: Schema.Void,
    }),
    burn: operation({
      says: "Burns all books.",
      input: {},
      output: Schema.Void,
      who: { staff: { can: "any staff" } },
    }),
    print: operation({
      says: "Asks a printer, which takes a while.",
      input: {},
      output: Schema.String,
      waits: true,
    }),
  },
  hooks: {
    lost: hook({
      says: "A book is gone.",
      input: { book: Schema.String, at: Schema.DateFromString },
      output: Schema.Int,
    }),
  },
});
const booksModule = defineModule(books, {
  migrations: [["CREATE TABLE lent (book TEXT PRIMARY KEY, whom TEXT NOT NULL) STRICT"]],
  handlers: {
    lend: Effect.fnUntraced(function* ({ book, to }) {
      if (to === "nobody")
        return yield* new Refusal({ code: "invalid", message: "Lend it to somebody." });
      const { sql } = yield* Database;
      yield* sql`INSERT INTO lent VALUES (${book}, ${to})`;
    }),
    lose: Effect.fnUntraced(function* ({ book }) {
      const { sql } = yield* Database;
      yield* sql`DELETE FROM lent WHERE book = ${book}`;
      yield* tell(books, "lost", { book, at: new Date(0) });
    }),
    burn: () => Effect.void,
    print: () => Effect.promise(async () => scheduler.wait(1).then(() => "a page")),
  },
});

const wishes = contract("acme-wishes", {
  operations: {
    grant: operation({
      says: "Lends a book to whoever wished for it, and forgets the wish.",
      input: {
        book: Schema.String,
        to: Schema.String,
        deposit: Schema.optionalKey(Schema.Int),
        how: Schema.Literals(["well", "badly", "by fire"]),
      },
      output: Schema.Struct({ left: Schema.Int }),
      who: { staff: { can: "any staff" }, business: true },
    }),
    due: operation({
      says: "Give the return date for a loan.",
      input: { borrowed: Schema.Date },
      output: Schema.DateFromString,
      reads: true,
    }),
    leaflet: operation({
      says: "Prints something about all wishes.",
      input: { inside: Schema.Boolean },
      output: Schema.String,
      waits: true,
    }),
  },
});
const remindJob = job("acme-wishes.remind", { book: Schema.String });
const readBooks = rowsOf(Schema.Struct({ book: Schema.String }));
const countWishes = Effect.gen(function* () {
  const { sql } = yield* Database;
  return (yield* readBooks(sql`SELECT book FROM acme_wishes_books`)).length;
});
let atHook = Effect.void;
const wishesModule = defineAddedModule(wishes, {
  migrations: [
    [
      "CREATE TABLE acme_wishes_books (book TEXT PRIMARY KEY) STRICT",
      "INSERT INTO acme_wishes_books VALUES ('Emma'), ('Dune')",
    ],
  ],
  handlers: {
    grant: Effect.fnUntraced(function* ({ how, ...loan }) {
      const { book } = loan;
      const { sql } = yield* Database;
      yield* sql`DELETE FROM acme_wishes_books WHERE book = ${book}`;
      yield* ask(books, "lend", loan);
      if (how === "by fire") yield* ask(books, "burn", {});
      if (how === "badly")
        return yield* new Refusal({ code: "condition", message: "It fell down." });
      yield* yield* (yield* Jobs).save(remindJob, { book });
      return { left: yield* countWishes };
    }),
    due: ({ borrowed }) => Effect.succeed(new Date(borrowed.getTime() + 7 * 86_400_000)),
    leaflet: ({ inside }) =>
      inside
        ? Effect.flatMap(Database, ({ transaction }) => transaction(ask(books, "print", {})))
        : ask(books, "print", {}),
  },
  jobs: [
    doing(remindJob, ({ book }) =>
      Effect.flatMap(
        Database,
        ({ sql }) => sql`INSERT INTO acme_wishes_books VALUES (${`After ${book}`})`,
      ),
    ),
  ],
  answers: [
    answerTo(
      books,
      "lost",
      Effect.fnUntraced(function* ({ book, at }) {
        const { sql } = yield* Database;
        yield* sql`INSERT INTO acme_wishes_books VALUES (${`${book} of ${at.getUTCFullYear()}`})`;
        yield* atHook;
        return yield* countWishes;
      }),
    ),
  ],
  attention: Effect.gen(function* () {
    const { staff } = yield* Call;
    return [
      {
        needs: "settings.edit",
        section: "waiting" as const,
        title: `${yield* countWishes} wishes`,
        detail: staff?.name ?? "",
        count: null,
        at: null,
        by: null,
        opens: null,
      },
    ];
  }),
});

const openLibrary = (others: readonly Module<GivenServices>[] = []) => {
  const added = connect([wishesModule, ...others]);
  const modules = [booksModule, ...adopt(added, ["books"]).modules];
  return openModules({
    modules: [...modules, attentionModule(modules)],
    layer: (storage) => AddedModules.layer(added, { storage, address: "https://library.example" }),
    definition,
  });
};
const asking = (library: Awaited<ReturnType<typeof openLibrary>>) =>
  library.asking<OperationsOf<typeof attention | typeof books | typeof wishes>>();
/** One by a third author, with nothing in it but this. */
const roomsModule = (parts: Partial<Module<GivenServices>>): Module<GivenServices> => ({
  id: "acme-rooms",
  migrations: [],
  ...parts,
});

it("saves what a module of the site and one of Pakshi write together, or nothing of it", async () => {
  const library = await openLibrary();
  const call = asking(library);
  const wish = { book: "Emma", to: "Asha", how: "well" } as const;
  await expect(call("acme-wishes.grant", { ...wish, how: "badly" })).rejects.toMatchObject({
    code: "condition",
  });
  await expect(call("acme-wishes.grant", { ...wish, to: "nobody" })).rejects.toMatchObject({
    message: "Lend it to somebody.",
  });
  await expect(call("acme-wishes.grant", { ...wish, how: "by fire" })).rejects.toThrow(
    "books.burn is only for staff",
  );
  expect(await library.rows("SELECT * FROM lent")).toEqual([]);

  expect(await call("acme-wishes.grant", wish)).toEqual({ left: 1 });
  expect(await library.rows("SELECT * FROM lent")).toEqual([{ book: "Emma", whom: "Asha" }]);
  await library.settle();
  expect(await library.rows("SELECT book FROM acme_wishes_books ORDER BY book")).toEqual([
    { book: "After Emma" },
    { book: "Dune" },
  ]);
});

it("refuses a deposit the installed module passes to a lender that does not accept one", async () => {
  const call = asking(await openLibrary());
  await expect(
    call("acme-wishes.grant", { book: "Emma", to: "Asha", how: "well", deposit: 500 }),
  ).rejects.toMatchObject({ code: "invalid", message: expect.stringContaining("deposit") });
});

it("lets it join in at a hook, and undoes everything if it refuses or waits there", async () => {
  const library = await openLibrary();
  const call = asking(library);
  await call("books.lend", { book: "Middlemarch", to: "Asha" });
  const wishesNow = () => library.rows("SELECT book FROM acme_wishes_books ORDER BY book");
  const before = await wishesNow();

  atHook = Effect.promise(() => scheduler.wait(1));
  await expect(call("books.lose", { book: "Middlemarch" })).rejects.toMatchObject({
    module: "acme-wishes",
    hasWaited: true,
  });
  atHook = Effect.die(new Error("a mistake of theirs"));
  await expect(call("books.lose", { book: "Middlemarch" })).rejects.toMatchObject({
    module: "acme-wishes",
    hasWaited: false,
  });
  expect(await wishesNow()).toEqual(before);
  expect(await library.rows("SELECT book FROM lent")).toHaveLength(1);

  atHook = Effect.void;
  await call("books.lose", { book: "Middlemarch" });
  expect(await wishesNow()).toContainEqual({ book: "Middlemarch of 1970" });
});

it("passes dates both ways when a built-in module asks an installed module", async () => {
  const library = await openLibrary();
  const due = await library.during(ask(wishes, "due", { borrowed: new Date("2027-03-28") }));
  expect(due).toEqual(new Date("2027-04-04"));
});

it("waits for what takes a while, and never inside a transaction", async () => {
  const call = asking(await openLibrary());
  expect(await call("acme-wishes.leaflet", { inside: false })).toBe("a page");
  await expect(call("acme-wishes.leaflet", { inside: true })).rejects.toThrow(
    "nobody can ask for it in a transaction",
  );
});

it("shows staff what all others found when one module fails at it, and names that one", async () => {
  const library = await openLibrary([
    roomsModule({ attention: Effect.die(new Error("a mistake of theirs")) }),
  ]);
  const olga = {
    id: "olga",
    name: "Olga",
    email: "olga@library.example",
    permissions: ["settings.edit"],
    hasAuthenticator: false,
    passedSecondStep: false,
    language: "en",
  } as const;
  const found = await asking(library)("attention.list", {}, { staff: olga });
  expect(found.map(({ title }) => title)).toEqual([
    "2 wishes",
    "The module acme-rooms couldn't say what needs you",
  ]);
});

it("takes no name of another module for a job", () => {
  const taking = roomsModule({ work: [doing(job("data.tidy", {}), () => Effect.void)] });
  expect(() => connect([taking])).toThrow('"data.tidy" of the module acme-rooms has to begin with');
});

it.each([
  "CREATE TABLE settings (id TEXT) STRICT",
  "ALTER TABLE lent ADD COLUMN room TEXT",
  "DROP TABLE lent",
  "CREATE TABLE acme_rooms_kept (book TEXT REFERENCES lent (book)) STRICT",
])("refuses a migration that touches a table of others: %s", async (statement) => {
  await expect(openLibrary([roomsModule({ migrations: [[statement]] })])).rejects.toThrow(
    /begins with "acme_rooms_"|refers to the table "lent"/u,
  );
});
