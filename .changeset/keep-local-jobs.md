---
"@pakshi/cli": patch
"create-pakshi": patch
---

`pakshi dev` no longer loses jobs, such as emails, that are still waiting when you change `pakshi.config.ts` or a file it imports. They are sent once the local Runtime is back. A job that was running at that moment can run twice.
