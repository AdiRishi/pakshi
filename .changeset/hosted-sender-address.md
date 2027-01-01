---
"@pakshi/cli": patch
---

On Pakshi Cloud, Studio now shows the address that readers see on emails, such as school@mail.sites.example, in place of the `email.from` address in the site's code. If Cloudflare refuses that address, staff read that the host has to set it up, and not the site. Upgrade the host before the sites. An older host cannot answer this question.
