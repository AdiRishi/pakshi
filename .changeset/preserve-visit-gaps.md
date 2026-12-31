---
"@pakshi/cli": patch
---

If you run a private reporting Worker, redeploy it and every connected Runtime with the same CLI release. Visits can fail to load while their versions differ.

Studio marks reports incomplete after a Runtime restart or database rewind if the site might have lost page views. It shows known counts and leaves unknown counts blank. If a refresh fails, Studio shows the last successful report and its age while the Runtime still has it in memory.
