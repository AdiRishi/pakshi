---
"@pakshi/cli": minor
---

`pakshi pull walks` saves the live source of the Pakshi Cloud project `walks` in the folder `walks` and links that folder to it. `pakshi status` lists what needs a person on the linked project. With `--account-id` and `--name`, both still work on a site in your own Cloudflare account.

A login can have the new permission `diagnose`, which `pakshi status` needs. `pakshi login --read-only` includes it.
