---
"pakshi": minor
"@pakshi/content": minor
"@pakshi/content-runtime": minor
"@pakshi/staff": minor
"@pakshi/cli": minor
---

Rename a top-level Content or private record field by keeping its original storage key, for example `startLocation: text({ key: "meetingPoint" })`. Each build uses its own field names for the same data. Studio uses the active release. The publisher blocks an unknown removal and reports the key to keep.

Upgrade the Runtime before deploying a build that uses explicit storage keys.
