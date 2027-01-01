import type { WorkerVersionMetadata } from "@cloudflare/workers-types";
import { type Json, publicReadSeconds } from "@repo/definition/wire";
import { readUsage } from "@repo/module/usage";
import type { SearchBinding } from "@repo/search/runtime";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

import { openDeployer } from "../integration/deployer.ts";
import { rows } from "../support/database.ts";
import { activateRelease, askAsSite, openAsOwner, openSite, siteOf } from "../support/studio.ts";
import { restart, run, site } from "../support/usage.ts";

const midnight = Date.UTC(2040, 0, 2);
const tomorrow = Date.UTC(2040, 0, 3);
const version = {
  id: "1f97c4b7-4810-40ab-a9b1-af4d515accd3",
  tag: "",
  timestamp: "2040-01-01T00:00:00Z",
} satisfies WorkerVersionMetadata;
const news = siteOf({
  languages: ["en", "fr"],
  email: { from: "hello@site.example", provider: "site" },
  collections: {
    articles: { made: "content", fields: { title: { kind: "text", translated: true } } },
  },
  search: { articles: { title: "both" } },
});
const report = (since = midnight, until = tomorrow) =>
  run(readUsage("search.remote", [{ scope: "local", producer: "search", since, until }]));
const visitor = { guest: "reader" };
const question = {
  mode: "hybrid",
  words: "Rain",
  in: ["articles"],
  limit: 5,
  languages: ["en", "fr"],
};
const find = async (input: typeof question = question, release = 1) =>
  (await askAsSite("search.find", input, null, visitor, release)).json();

function bind(
  search: SearchBinding["search"] = async ({ query = "" }) => ({ search_query: query, chunks: [] }),
) {
  const queries: string[] = [];
  const uploads = new Map<string, string>();
  const index: SearchBinding = {
    search(input) {
      if (this !== index) throw new Error("Wrong search receiver");
      queries.push(input.query ?? "");
      return search(input);
    },
    items: {
      async list() {
        return { result: [] };
      },
      async delete() {},
      async upload(key, content) {
        if (typeof content === "string") uploads.set(content, key);
        return {
          id: crypto.randomUUID(),
          key,
          status: "completed",
          source_id: "builtin",
          next_action: "INDEX",
        };
      },
    },
  };
  Object.assign(env, { VERSION: version, AI_SEARCH: index });
  return { uploads, queries };
}

beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: midnight }));
afterEach(() => {
  vi.useRealTimers();
  for (const key of ["VERSION", "AI_SEARCH", "SIMULATED", "HOSTED_SEARCH"])
    Reflect.deleteProperty(env, key);
});

async function openReleases() {
  const first = await openSite(news);
  const { post } = await openDeployer();
  const prepared = await post("/deploy/prepare", JSON.stringify({ ...news, name: "Journal" }), {
    "Pakshi-Version": "next",
  });
  const { release: second } = await prepared.json<{ release: number }>();
  await activateRelease(second);
  return { first, second };
}

it("adds starts from both releases in the same millisecond and opens a new UTC day after restart", async () => {
  bind();
  vi.setSystemTime(tomorrow - 1);
  const { first, second } = await openReleases();
  expect(await find({ ...question, mode: "exact" }, first)).toEqual({ ok: [] });
  expect(await find({ ...question, words: " " }, second)).toEqual({ ok: [] });
  expect(await report()).toMatchObject({ total: null });
  expect(await find(question, first)).toEqual({ ok: [] });
  expect(await find(question, second)).toEqual({ ok: [] });
  expect(await report()).toMatchObject({ total: 4, sourceVersion: 4, coverage: "partial" });
  await restart(site());
  expect(await find(question, first)).toEqual({ ok: [] });
  vi.setSystemTime(tomorrow);
  expect(await find(question, second)).toEqual({ ok: [] });
  expect(await report()).toMatchObject({ total: 6, sourceVersion: 6 });
  expect(await report(tomorrow, tomorrow + 1)).toMatchObject({ total: 2, sourceVersion: 2 });
});

const english = { ...question, languages: ["en"] };

async function publish(
  values: Record<string, Json>,
  article = { collection: "articles", id: "weather" },
) {
  vi.setSystemTime(Date.now() + publicReadSeconds * 1000);
  const owner = await openAsOwner();
  const draft = await owner.call("content.save_draft", {
    ...article,
    language: "en",
    values,
    seo: null,
    revision: null,
  });
  await owner.call("content.publish", { ...article, languages: ["en"], revision: draft.revision });
}

async function runIndex() {
  using waitUntil = await runInDurableObject(site(), (_, state) => vi.spyOn(state, "waitUntil"));
  await runDurableObjectAlarm(site());
  for (const [work] of waitUntil.mock.calls) await work;
}

it("keeps earlier matches on timeout and counts both the lost page and the failed retry", async () => {
  const lost = Promise.withResolvers<Awaited<ReturnType<SearchBinding["search"]>>>();
  let retry = false;
  const { uploads } = bind(({ ai_search_options }) => {
    if (ai_search_options?.retrieval?.filters?.entry) return lost.promise;
    if (retry) throw new Error("Unavailable");
    const key = uploads.get("Cloudburst");
    if (!key) throw new Error("The search index is empty");
    const hit = { id: "one", item: { key }, type: "text", score: 0.9, text: "Cloudburst" };
    return Promise.resolve({ search_query: "Rain", chunks: Array.from({ length: 50 }, () => hit) });
  });
  await openSite(news);
  await publish({ title: "Cloudburst" });
  await runIndex();
  expect(await report()).toMatchObject({ total: null });
  const match = { ok: [{ entry: { title: "Cloudburst" } }] };
  expect(await find(english)).toMatchObject(match);
  expect(await report()).toMatchObject({ total: 2 });
  lost.resolve({ search_query: "Rain", chunks: [] });
  retry = true;
  expect(await find(english)).toMatchObject(match);
  expect(await find({ ...english, words: "Cloudburst" })).toMatchObject(match);
  expect(await report()).toMatchObject({ total: 4 });
});

it("keeps word matches and never repeats a search when usage storage is unavailable", async () => {
  const { queries } = bind();
  await openSite(news);
  await publish({ title: "Rain" });
  await rows("ALTER TABLE pakshi_usage RENAME TO unavailable");
  const match = { ok: [{ entry: { title: "Rain" } }] };
  expect(await find({ ...english, mode: "exact" })).toMatchObject(match);
  expect(await find(english)).toMatchObject(match);
  expect(queries).toEqual(["Rain"]);
  await rows("ALTER TABLE unavailable RENAME TO pakshi_usage");
  expect(await find(english)).toMatchObject(match);
  expect(await report()).toMatchObject({ total: null });
  vi.setSystemTime(Date.now() + 30_000);
  expect(await find(english)).toMatchObject(match);
  expect(await report()).toMatchObject({ total: 1, coverage: "partial" });
});

it("keeps the restore gap separate from related searches made after the restore", async () => {
  bind();
  await openSite(news);
  await publish({ title: "Rain" });
  const restored = Date.now() + 1000;
  await rows("INSERT INTO pakshi_restores VALUES ('rewind', ?, ?)", midnight, restored);
  expect(await find(english)).toMatchObject({ ok: [{ entry: { title: "Rain" } }] });
  expect(await report(restored)).toMatchObject({ total: null });
  vi.setSystemTime(restored);
  expect(await related(1)).toEqual({ ok: [] });
  expect(await report(midnight, restored)).toMatchObject({ total: null, gap: "rewind" });
  expect(await report(restored)).toMatchObject({ total: 1, coverage: "partial" });
});

const hosted = {
  id: "current",
  search: { installation: "test", projectId: "news", previewId: null },
};
it.each([
  { kind: "hosted", bindings: { VERSION: hosted } },
  { kind: "old hosted", bindings: { VERSION: { id: "previous" } } },
  { kind: "unidentified", bindings: { VERSION: undefined } },
  { kind: "incomplete", bindings: { VERSION: { id: version.id, tag: "" } } },
  { kind: "unbound", bindings: { AI_SEARCH: undefined } },
  { kind: "preview", bindings: { SIMULATED: "preview" } },
  { kind: "local", bindings: { SIMULATED: "true" } },
])("keeps $kind searches out of standalone usage", async ({ bindings }) => {
  const { queries } = bind();
  Object.assign(env, bindings);
  await openSite(news);
  expect(await find(english)).toEqual({ ok: [] });
  expect(queries).toEqual([]);
  expect(await report()).toMatchObject({ total: null });
});

it("sends each hosted page through the host and keeps word matches when it refuses", async () => {
  const { queries } = bind();
  const starts: string[] = [];
  const service = {
    async search(input: Parameters<SearchBinding["search"]>[0]) {
      starts.push(input.query ?? "");
      if (starts.length === 1) throw new Error("The host is unavailable");
      return null;
    },
  };
  Object.assign(env, { VERSION: hosted, HOSTED_SEARCH: service });
  const { first, second } = await openReleases();
  await publish({ title: "Rain" });
  const match = { ok: [{ entry: { title: "Rain" } }] };
  expect(await find({ ...english, mode: "exact" })).toMatchObject(match);
  expect(await find(question, first)).toMatchObject(match);
  await restart(site());
  expect(await find(question, second)).toMatchObject(match);
  expect(starts).toEqual(["Rain", "Rain", "Rain", "Rain"]);
  expect(queries).toEqual([]);
  expect(await report()).toMatchObject({ total: null });
});

it("reports an unavailable semantic search and admits a fresh attempt after recovery", async () => {
  bind();
  let online = false;
  const service = {
    async search(input: Parameters<SearchBinding["search"]>[0]) {
      if (!online || input.ai_search_options?.retrieval?.retrieval_type !== "vector") return null;
      return { search_query: input.query, chunks: [] };
    },
  };
  Object.assign(env, { VERSION: hosted, HOSTED_SEARCH: service });
  await openSite(news);
  await publish({ title: "Rain" });
  const semantic = { ...english, mode: "semantic" };
  expect(await find(semantic)).toMatchObject({ refused: { code: "condition" } });
  online = true;
  expect(await find(semantic)).toEqual({ ok: [] });
  online = false;
  expect(await find(semantic)).toEqual({ ok: [] });
  expect(await report()).toMatchObject({ total: null });
});

it("refuses a query that does not choose a mode", async () => {
  bind();
  await openSite(news);
  expect(
    await askAsSite(
      "search.find",
      { words: "Rain", languages: null, in: null, limit: 5 },
      null,
      visitor,
    ).then((response) => response.json()),
  ).toMatchObject({ refused: { code: "invalid" } });
  expect(await report()).toMatchObject({ total: null });
});

it("refuses a release that would send private fields to AI Search", async () => {
  await openSite(news);
  const { post } = await openDeployer();
  const invalid = {
    ...news,
    collections: {
      articles: { made: "content", fields: { title: { kind: "text", private: true } } },
    },
  };
  const prepared = await post("/deploy/prepare", JSON.stringify(invalid));
  expect(prepared.status).toBe(422);
  expect(await prepared.text()).toContain("search.articles.title");
});

it("keeps format 6 queries working while the site upgrades", async () => {
  const retrieval: (string | undefined)[] = [];
  bind(async ({ query = "", ai_search_options }) => {
    retrieval.push(ai_search_options?.retrieval?.retrieval_type);
    return { search_query: query, chunks: [] };
  });
  await openSite({ ...news, format: 6, search: { articles: ["title"] } });
  const input = { words: "Rain", languages: null, in: null, limit: 5 };
  const ask = async (exact?: boolean) =>
    (await askAsSite("search.find", exact ? { ...input, exact } : input, null, visitor)).json();
  expect(await ask(true)).toEqual({ ok: [] });
  expect(await report()).toMatchObject({ total: null });
  expect(await ask()).toEqual({ ok: [] });
  expect(retrieval).toEqual(["hybrid"]);
  expect(await report()).toMatchObject({ total: 1 });
});

it("shares the vector page between explicit semantic and hybrid searches until expiry", async () => {
  const modes: (string | undefined)[] = [];
  bind(async ({ query = "", ai_search_options }) => {
    modes.push(ai_search_options?.retrieval?.retrieval_type);
    return { search_query: query, chunks: [] };
  });
  await openSite(news);
  const words = { ...english, mode: "fullText" };
  const meaning = { ...english, mode: "semantic" };
  expect(await find(words)).toEqual({ ok: [] });
  expect(await report()).toMatchObject({ total: null });
  expect(await Promise.all([find(meaning), find(meaning)])).toEqual([{ ok: [] }, { ok: [] }]);
  expect(await find(english)).toEqual({ ok: [] });
  expect(await find(meaning)).toEqual({ ok: [] });
  expect(await report()).toMatchObject({ total: 1 });
  vi.setSystemTime(midnight + 30_000);
  expect(await find(meaning)).toEqual({ ok: [] });
  expect(await report()).toMatchObject({ total: 2 });
  expect(modes).toEqual(["vector", "vector"]);
});

const related = async (
  release: number,
  entry: Record<string, string> = { articles: "weather" },
  mode: "semantic" | "hybrid" = "hybrid",
) => {
  const input = { mode, entry, language: "en", in: ["articles"], limit: 3 };
  return (await askAsSite("search.like", input, null, visitor, release)).json();
};

it("uses only text that both the previous and live release allow for related searches", async () => {
  const { queries, uploads } = bind();
  const text = { kind: "text", translated: true } as const;
  const collections = {
    articles: { made: "content", fields: { title: text, summary: text, code: text } },
  } as const;
  const previous = await openSite({
    ...news,
    collections,
    search: { articles: { title: "both", summary: "both", code: "fullText" } },
  });
  await openSite({
    ...news,
    collections,
    search: { articles: { title: "both", summary: "fullText", code: "both" } },
  });
  await publish({ title: "Rain", summary: "Local address", code: "A-12" });
  await runIndex();
  expect([...uploads.keys()].toSorted()).toEqual(["A-12", "Rain"]);
  expect(await related(previous)).toEqual({ ok: [] });
  expect(queries).toEqual(["Rain"]);
});

it("does not start remote searches from an old page once all fields are local", async () => {
  const { queries } = bind();
  const previous = await openSite(news);
  await openSite({ ...news, search: { articles: { title: "fullText" } } });
  await publish({ title: "Rain" });
  expect(await related(previous)).toEqual({ ok: [] });
  expect(await find(english, previous)).toMatchObject({ ok: [{ entry: { title: "Rain" } }] });
  expect(queries).toEqual([]);
  expect(await report()).toMatchObject({ total: null });
});

it("keeps newly private list text out of related queries from a previous release", async () => {
  const { queries } = bind();
  const library = (isPrivate: boolean) =>
    siteOf({
      ...news,
      languages: ["en"],
      collections: {
        ...news.collections,
        books: {
          made: "content",
          fields: {
            title: { kind: "text" },
            chapters: { kind: "list", fields: { note: { kind: "text", private: isPrivate } } },
          },
        },
      },
      search: { ...news.search, books: { title: "both", chapters: "both" } },
    });
  const previous = await openSite(library(false));
  await openSite(library(true));
  await publish(
    { title: "Cities", chapters: [{ note: "Secret" }] },
    { collection: "books", id: "atlas" },
  );
  expect(await related(previous, { books: "atlas" }, "semantic")).toEqual({ ok: [] });
  expect(queries).toEqual(["Cities"]);
});
