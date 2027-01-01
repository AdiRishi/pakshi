---
"@pakshi/cli": patch
"pakshi": patch
---

Run `pakshi basin plan` to preview the private reporting Worker, stream, catalog, bucket, sink and pipeline. Provide separate sink and reader credentials before applying. After an interrupted create, preview recovery with `--recover` and the verified resource ID. Connect the printed Worker name and redeploy the Runtime. Operators can use `pakshi basin prune` to expire old rows or retire one disconnected site's history.
