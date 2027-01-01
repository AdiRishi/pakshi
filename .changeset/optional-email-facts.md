---
"pakshi": patch
"@pakshi/cli": patch
---

Use `optional: ["room"]` in a named email to omit the room row in HTML and plain text when you send a booking without a room. Totals and placeholders still require values. Studio flags saved wording that uses a newly optional value and falls back to the site's wording for that field.
