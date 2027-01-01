---
"@pakshi/cli": patch
---

Staff can confirm a saved email draft for a reviewed audience through `email.send_draft`. Pakshi checks the recipients again before accepting the send. If a reply is lost, retry the same request in the same session to recover the communication ID. A fresh preview and confirmation starts another send.
