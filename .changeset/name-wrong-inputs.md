---
"@pakshi/runtime": minor
"@pakshi/cli": minor
---

A wrong input to a module now gets an answer that names each wrong property and lists the accepted ones, such as `city: Unknown property. Accepted: town.` This covers calls from site code, the staff API, image uploads and a module's settings. All the problems come in one answer, one on each line.

A module that reads a request itself can check it the same way with `decodeInput(schema)`.
