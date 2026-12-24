---
"@pakshi/runtime": minor
"@pakshi/data-runtime": minor
"@pakshi/content-runtime": minor
"@pakshi/forms-runtime": patch
---

Studio downloads any list of records, entries or a module's page as a CSV file, with the filters that are set. Modules get it for each `page()`, and `exportRows` and `csvFile` offer the same to a module with its own screen. The Inbox export opens in Excel with its accents intact.
