import type { AiSearchItemInfo } from "@cloudflare/workers-types";
import * as Schema from "effect/Schema";

import type { SearchBinding } from "../src/runtime.ts";

const metadata = Schema.Struct({
  collection: Schema.String,
  entry: Schema.String,
  language: Schema.String,
});
const readMetadata = Schema.decodeUnknownSync(metadata);
interface Document extends AiSearchItemInfo {
  text: string;
  metadata: typeof metadata.Type;
}

/** The item API acknowledges a write before the hybrid index sees it. */
export function instanceInMemory(
  score: (
    question: string,
    text: string,
    retrieval: "vector" | "hybrid" | "keyword" | undefined,
  ) => number = () => 0,
) {
  const items = new Map<string, Document>();
  const ingested: string[] = [];
  let beforeUpload: (() => Promise<void>) | undefined;
  let visible: Document[] = [];
  let works = true;
  let immediate = true;
  const catchUp = () => {
    visible = [...items.values()];
    for (const item of visible) item.status = "completed";
  };
  const available = () => {
    if (!works) throw new Error("AI Search unavailable");
  };
  const instance: SearchBinding = {
    items: {
      async upload(key, content, options) {
        available();
        if (typeof content !== "string") throw new Error("Expected a text item");
        const before = beforeUpload;
        beforeUpload = undefined;
        await before?.();
        ingested.push(content);
        const item: Document = {
          id: items.get(key)?.id ?? crypto.randomUUID().replaceAll("-", ""),
          key,
          text: content,
          metadata: readMetadata(options?.metadata),
          status: "queued",
          source_id: "builtin",
          next_action: "INDEX",
        };
        items.set(key, item);
        if (immediate) catchUp();
        return item;
      },
      async delete(id) {
        available();
        const item = [...items.values()].find((item) => item.id === id);
        if (!item) throw new Error("ai_search_item_not_found");
        items.delete(item.key);
        if (immediate) catchUp();
      },
      async list({ key, page = 1, per_page = 20 } = {}) {
        available();
        const all = [...items.values()].filter((item) => !key || key === item.key);
        return { result: all.slice((page - 1) * per_page, page * per_page) };
      },
    },
    async search({ query = "", ai_search_options }) {
      available();
      const retrieval = ai_search_options?.retrieval;
      if (!retrieval) throw new Error("Missing retrieval options");
      const filters = retrieval.filters;
      const excluded = filters?.entry;
      const included = filters?.collection;
      const rows = visible.filter(
        ({ metadata }) =>
          metadata.language === filters?.language &&
          included &&
          typeof included === "object" &&
          "$in" in included &&
          included.$in?.includes(metadata.collection) &&
          !(
            excluded &&
            typeof excluded === "object" &&
            "$nin" in excluded &&
            excluded.$nin?.includes(metadata.entry)
          ),
      );
      const chunks = rows
        .map(({ id, key, text }) => ({
          id,
          item: { key },
          type: "text",
          text,
          score: score(query, text, retrieval.retrieval_type),
        }))
        .filter((item) => item.score > 0)
        .sort((a, b) => b.score - a.score)
        .slice(0, retrieval.max_num_results);
      return { search_query: query, chunks };
    },
  };
  return {
    ...instance,
    ingested,
    holdNextUpload() {
      const started = Promise.withResolvers<void>();
      const reply = Promise.withResolvers<void>();
      beforeUpload = () => {
        started.resolve();
        return reply.promise;
      };
      return {
        started: started.promise,
        succeed: reply.resolve,
        fail: () => reply.reject(new Error("AI Search unavailable")),
      };
    },
    fail: () => {
      works = false;
    },
    recover: () => {
      works = true;
    },
    delay: () => {
      immediate = false;
    },
    catchUp,
    texts: () => [...items.values()].map((item) => item.text),
    lose: (text: string) => {
      for (const item of items.values()) if (item.text === text) items.delete(item.key);
      catchUp();
    },
  };
}
