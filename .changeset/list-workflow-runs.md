---
"@pakshi/cli": minor
"@pakshi/staff": minor
---

Studio has an Activity page. The site's owner can see schedules, run a job now, and retry failures. Staff with `workflows.manage` can start workflows, follow each run, and send decisions.

List workflow runs with `workflows.list`, and start, inspect and signal them with the staff client's `workflows` methods. Job deliveries now show when they were saved and whether staff started them by hand. A session's `modules` includes `jobs:report` and `workflows:list` when the site has that activity and its Runtime can report it.
