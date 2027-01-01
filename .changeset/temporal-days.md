---
"pakshi": patch
"@pakshi/cli": patch
"@pakshi/module": patch
---

Use `site.dayRange()` to filter a datetime field to the current calendar day in the site's time zone, or pass a date such as `site.dayRange("2027-03-28")`. The result includes the first instant of that day and excludes the start of the next day.

Studio preserves the exact time when staff edit another field. Staff can choose either offset when an hour repeats. Forms and imports reject nonexistent times and invalid dates. Include an offset or `Z` for an absolute timestamp. Existing Workers need a compatibility date of 2026-12-01 or later or the `temporal` flag.
