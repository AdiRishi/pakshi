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
import { definition } from "./site.ts";

const Loan = Schema.Struct({ book: Schema.String, whom: Schema.String });
const readLoans = rowsOf(Loan);
const books = contract("books", {
  operations: {
    loans: operation({
      says: "Lists current loans.",
      input: {},
      reads: true,
      output: Schema.Array(Loan),
    }),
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
    loans: () =>
      Database.use(({ sql }) => readLoans(sql`SELECT book, whom FROM lent ORDER BY book`)),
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
    print: () => Effect.promise(() => Promise.resolve("a page")),
  },
});

const wishes = contract("acme-wishes", {
  operations: {
    list: operation({
      says: "Lists outstanding wishes.",
      input: {},
      reads: true,
      output: Schema.Array(Schema.String),
    }),
    grant: operation({
      says: "Lends a book to whoever wished for it, and forgets the wish.",
      input: {
        book: Schema.String,
        to: Schema.String,
        deposit: Schema.optionalKey(Schema.Int),
        action: Schema.Literals(["lend", "refuse", "burn"]),
      },
      output: Schema.Struct({ left: Schema.Int }),
      who: { business: true },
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
const wishlist = Effect.gen(function* () {
  const { sql } = yield* Database;
  const found = yield* readBooks(sql`SELECT book FROM acme_wishes_books ORDER BY book`);
  return found.map(({ book }) => book);
});
const countWishes = Effect.map(wishlist, (list) => list.length);
const wishesModule = (atHook: Effect.Effect<void>) =>
  defineAddedModule(wishes, {
    migrations: [
      [
        "CREATE TABLE acme_wishes_books (book TEXT PRIMARY KEY) STRICT",
        "INSERT INTO acme_wishes_books VALUES ('Emma'), ('Dune')",
      ],
    ],
    handlers: {
      list: () => wishlist,
      grant: Effect.fnUntraced(function* ({ action, ...loan }) {
        const { book } = loan;
        const { sql } = yield* Database;
        yield* sql`DELETE FROM acme_wishes_books WHERE book = ${book}`;
        yield* ask(books, "lend", loan);
        if (action === "burn") yield* ask(books, "burn", {});
        const reminder = yield* (yield* Jobs).save(remindJob, { book });
        yield* reminder;
        if (action === "refuse")
          return yield* new Refusal({ code: "condition", message: "The book needs repair." });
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

const openLibrary = async ({
  others = [],
  atHook = Effect.void,
}: { others?: readonly Module<GivenServices>[]; atHook?: Effect.Effect<void> } = {}) => {
  const added = connect([wishesModule(atHook), ...others]);
  const installed = adopt(added, ["books"]);
  if (installed.fault) throw new Error(installed.fault);
  const modules = [booksModule, ...installed.modules];
  const library = await openModules({
    modules: [...modules, attentionModule(modules)],
    layer: (storage) => AddedModules.layer(added, { storage, address: "https://library.example" }),
    definition,
  });
  const call = library.asking<OperationsOf<typeof attention | typeof books | typeof wishes>>();
  return { call, during: library.during, settle: library.settle };
};
const roomsModule = (parts: Partial<Module<GivenServices>>): Module<GivenServices> => ({
  id: "acme-rooms",
  migrations: [],
  ...parts,
});

const wish = { book: "Emma", to: "Asha", action: "lend" } as const;

it("grants a wish, lends the book and delivers one reminder", async () => {
  const { call, settle } = await openLibrary();
  expect(await call("acme-wishes.grant", wish)).toEqual({ left: 1 });
  expect(await call("books.loans", {})).toEqual([{ book: "Emma", whom: "Asha" }]);
  expect(await call("acme-wishes.list", {})).toEqual(["Dune"]);
  await settle();
  expect(await call("acme-wishes.list", {})).toEqual(["After Emma", "Dune"]);
});

it.each([
  { module: "acme-wishes", request: { ...wish, action: "refuse" }, code: "condition" },
  { module: "books", request: { ...wish, to: "nobody" }, code: "invalid" },
] as const)(
  "keeps the wish without a loan or reminder when $module refuses",
  async ({ request, code }) => {
    const { call, settle } = await openLibrary();
    await expect(call("acme-wishes.grant", request)).rejects.toMatchObject({ code });
    await settle();
    expect(await call("books.loans", {})).toEqual([]);
    expect(await call("acme-wishes.list", {})).toEqual(["Dune", "Emma"]);
  },
);

it("prevents an installed module from using a staff-only operation during a loan", async () => {
  const { call } = await openLibrary();
  await expect(call("acme-wishes.grant", { ...wish, action: "burn" })).rejects.toThrow(
    /books\.burn.*staff/u,
  );
  expect(await call("books.loans", {})).toEqual([]);
  expect(await call("acme-wishes.list", {})).toEqual(["Dune", "Emma"]);
});

it("refuses a deposit the installed module passes to a lender that does not accept one", async () => {
  const { call } = await openLibrary();
  await expect(call("acme-wishes.grant", { ...wish, deposit: 500 })).rejects.toMatchObject({
    code: "invalid",
    message: expect.stringContaining("deposit"),
  });
});

it.each([
  { failure: "waits", atHook: Effect.never, hasWaited: true },
  { failure: "breaks", atHook: Effect.die(new Error("a mistake of theirs")), hasWaited: false },
])(
  "preserves the loan and wishes when the installed hook $failure",
  async ({ atHook, hasWaited }) => {
    const { call } = await openLibrary({ atHook });
    await call("books.lend", { book: "Middlemarch", to: "Asha" });
    await expect(call("books.lose", { book: "Middlemarch" })).rejects.toMatchObject({
      module: "acme-wishes",
      doing: "books.lost",
      hasWaited,
    });
    expect(await call("books.loans", {})).toEqual([{ book: "Middlemarch", whom: "Asha" }]);
    expect(await call("acme-wishes.list", {})).toEqual(["Dune", "Emma"]);
  },
);

it("replaces a lost loan with a dated wish from the installed hook", async () => {
  const { call } = await openLibrary();
  await call("books.lend", { book: "Middlemarch", to: "Asha" });
  await call("books.lose", { book: "Middlemarch" });
  expect(await call("books.loans", {})).toEqual([]);
  expect(await call("acme-wishes.list", {})).toEqual(["Dune", "Emma", "Middlemarch of 1970"]);
});

it("passes dates both ways when a built-in module asks an installed module", async () => {
  const library = await openLibrary();
  const due = await library.during(ask(wishes, "due", { borrowed: new Date("2027-03-28") }));
  expect(due).toEqual(new Date("2027-04-04"));
});

it("permits printing only outside a transaction", async () => {
  const { call } = await openLibrary();
  expect(await call("acme-wishes.leaflet", { inside: false })).toBe("a page");
  await expect(call("acme-wishes.leaflet", { inside: true })).rejects.toThrow(
    /waits.*transaction/u,
  );
});

it("shows staff outstanding wishes and identifies the module that failed", async () => {
  const library = await openLibrary({
    others: [roomsModule({ attention: Effect.die(new Error("a mistake of theirs")) })],
  });
  const olga = {
    id: "olga",
    name: "Olga",
    email: "olga@library.example",
    permissions: ["settings.edit"],
    hasAuthenticator: false,
    passedSecondStep: false,
    language: "en",
  } as const;
  const found = await library.call("attention.list", {}, { staff: olga });
  expect(found).toContainEqual(
    expect.objectContaining({ section: "waiting", title: "2 wishes", detail: "Olga" }),
  );
  expect(found).toContainEqual(
    expect.objectContaining({ section: "problem", title: expect.stringContaining("acme-rooms") }),
  );
});

it.each([
  "CREATE TABLE settings (id TEXT) STRICT",
  "ALTER TABLE lent ADD COLUMN room TEXT",
  "DROP TABLE lent",
  "CREATE TABLE acme_rooms_kept (book TEXT REFERENCES lent (book)) STRICT",
])("blocks a migration outside its module namespace: %s", async (statement) => {
  await expect(
    openLibrary({ others: [roomsModule({ migrations: [[statement]] })] }),
  ).rejects.toMatchObject({
    _tag: "MigrationFailed",
    message: expect.stringMatching(/acme-rooms.*("acme_rooms_"|table "lent")/u),
  });
});
