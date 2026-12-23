---
"pakshi": minor
"@pakshi/cli": minor
"@pakshi/staff": minor
---

Declare a workflow in `src/workflows/<name>.ts` with `defineWorkflow` from `pakshi/workflow`. The CLI records the compiled revision in each saved build so a running instance can keep its original code after redeployment. Give staff the `workflows.manage` permission to start runs, inspect their status and send decisions.
