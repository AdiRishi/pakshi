---
"@pakshi/cli": patch
---

Keep Studio and the local data open in `vite dev` and `npx pakshi dev` when an added module or tax calculator can't start in the Workers runtime, for example because it makes a random ID while it loads. Pakshi goes on with the version from before, says what is wrong and loads the corrected file. Before, you had to restart the server.
