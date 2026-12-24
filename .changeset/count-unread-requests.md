---
"@pakshi/forms-runtime": minor
"@pakshi/cli": patch
---

Studio counts the unread requests of all forms beside Inbox. The count reads an index, so it never downloads answers or scans read and archived requests. A staff app gets it from `staff.studio("badges", null)`.
