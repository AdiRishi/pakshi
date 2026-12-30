---
"@pakshi/cli": patch
---

Studio keeps visit reports incomplete after a Runtime restart or a database rewind that could have lost page views. It shows known counts and leaves unknown counts blank. If a refresh fails, Studio shows the time of the last successful read.
