---
"pakshi": patch
"@pakshi/cli": patch
---

Choose how Pakshi indexes each published field and how each search matches it. A site that uses only `fullText` needs no AI Search instance.

Replace arrays such as `search: { stories: ["title", "notes"] }` with `search: { stories: { title: "both", notes: "fullText" } }`. Use `fullText` for private fields. Use `semantic` for fields that only AI Search should match. Add `mode: "hybrid"` to existing `find` and `like` options to keep combined results, or choose `fullText` or `semantic`. Replace `exact: true` on `find` with `mode: "exact"`.

Deploy the updated Runtime and site together. Pakshi rebuilds the index from published content and withdraws passages that no longer belong in AI Search.
