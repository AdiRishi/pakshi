---
"pakshi": minor
"@pakshi/content": minor
"@pakshi/data-runtime": minor
"@pakshi/staff": minor
"@pakshi/cli": minor
"create-pakshi": minor
---

Declare every collection once, in `defineSite({ collections, modules })`, with field builders from `pakshi`. Set `publishing: true` for drafts and publication. Read and write the rest through `site.data`, where your code has every record and decides who may see it.

Records support references with `include`, `count`, conditional `increment`, unique rules over several fields, and deletion. Use `site.data.batch()` to save several records together or none of them. An invalid write names each field and its problem.

Staff can browse, filter, add and edit records in Studio. Use `action` to add a button with typed input that runs your own code and returns its own message. Mark a field `readOnly` to let only site code change it.
