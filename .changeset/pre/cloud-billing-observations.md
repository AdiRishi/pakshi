---
"@pakshi/cli": patch
---

Pakshi Cloud can show Cloudflare account usage and USD usage charges in Installation under Usage. To opt in, set two secrets on the Engine Worker. Set `BILLING_OPERATOR` to one installation administrator's email address and `BILLING_TOKEN` to a separate token with Billing Read for the installation account. Leave the deployment token unchanged. Cloudflare restricts access to these reports. Missing readings stay unknown and a failed refresh preserves earlier readings with their age.
