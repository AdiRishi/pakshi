---
"@pakshi/forms": minor
"@pakshi/forms-runtime": minor
"@pakshi/staff": minor
"@pakshi/cli": minor
---

Send signed form submissions to a webhook whose address and key only the host knows. For `webhook: "crm"`, set `PAKSHI_FORMS_CRM_URL` and `PAKSHI_FORMS_CRM_SECRET`. Staff can see the delivery status and send a failed webhook again, separately from email.
