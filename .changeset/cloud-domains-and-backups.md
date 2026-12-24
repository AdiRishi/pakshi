---
"@pakshi/cli": minor
---

`pakshi domain`, `pakshi inspect` and `pakshi backup` now also work on a Pakshi Cloud project. Leave out `--account-id` and `--name` in a folder that is linked to it.

`pakshi domain attach www.example.com` prints the two DNS records to set for the domain. Run it again to connect the domain. `pakshi backup` writes the archive on your machine, and `pakshi restore` reads it like any other.
