---
"@pakshi/forms": minor
"@pakshi/forms-runtime": minor
"@pakshi/staff": minor
"@pakshi/cli": minor
"create-pakshi": minor
---

Forms is now an ordinary module, so a release can change its settings. Staff apps call it with `staff.forms(operation, input)`, and its permissions start with `forms.`, as in `forms.inbox.read`.

`site.forms.submit` can answer `limited` when one visitor sends too many requests. For `notify: "duty"`, add the Email module and set `PAKSHI_FORMS_DUTY_EMAIL` to the address that receives notifications.

Studio no longer replaces a longer retention period that a colleague chose while someone was confirming a shorter one.
