---
"@pakshi/cli": minor
---

A standalone site remembers that it is a test site. Pass `--simulate-email` to its first deployment only. Before, a later deployment without the option sent real email if the mail settings were there. A site that is live with real email refuses the option, and `pakshi inspect` shows which of the two a site is.
