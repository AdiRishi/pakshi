---
"pakshi": patch
"@pakshi/cli": patch
---

Visits automatically records button and link clicks on interactive pages. The Runtime records submitted forms and first payments separately. Cross-visit history requires `analytics.identity: "consent"` and a visitor's agreement with `setAnalyticsConsent`.

Record custom events with `site.track` and the choices declared in `analytics.events`. Update private reporting before the Runtime. Add the nullable event columns in the packaged Visits stream schema to manually managed tables and streams. Earlier page views still count.
