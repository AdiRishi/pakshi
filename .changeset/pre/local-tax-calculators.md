---
"@pakshi/cli": patch
---

When running a Pakshi site with `vite dev`, put dummy values for a tax calculator's declared keys in `.dev.vars` and restart the server. Studio can check the calculator and try a quote. The calculator runs offline, so use a fixture that can answer without contacting a service. Hosted previews receive no keys.
