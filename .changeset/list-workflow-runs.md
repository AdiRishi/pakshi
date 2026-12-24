---
"@pakshi/staff": minor
"@pakshi/cli": minor
---

Studio has an Activity page. Staff with `jobs.read` can see schedules and failed jobs, and staff with `jobs.manage` can run them. Staff with `workflows.manage` can start workflows, follow each run, and send decisions.

List workflow runs with `workflows.list`, and start, inspect and signal them with the staff client's `workflows` methods.
