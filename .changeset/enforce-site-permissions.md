---
"@pakshi/cli": patch
"pakshi": patch
---

Pakshi Cloud checks each hosting action against the permissions an organization owner granted for that site. Project logins and deploy keys can only narrow those permissions. Hosted deployments no longer issue Studio owner links. The owner command remains available for standalone sites.

The CLI now reports hosted domain changes without requiring permission to read site status. A production login no longer promises preview access.
