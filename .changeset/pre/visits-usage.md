---
"@pakshi/cli": patch
---

Visits now records stream acceptances, JSON bytes and Basin SQL attempts in Usage. Upgrade the reporting Worker and redeploy the Runtime to collect these measurements. For hosted sites, upgrade the host first. Reports distinguish query attempts from billable scans.
