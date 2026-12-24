---
"@pakshi/cli": minor
---

`pakshi destroy --confirm walks` deletes the Pakshi Cloud project `walks` with its site, data, files and domains. The site goes offline first, and the deletion finishes by itself if you lose the connection. Nobody can use the name again. With `--account-id` and `--name`, the command still deletes a site in your own Cloudflare account.
