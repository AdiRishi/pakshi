---
"pakshi": minor
---

`Client` also takes the type of the object that `defineSite` gets first. Code that `pakshi.config.ts` imports, such as the code behind a staff action, can use `Client<typeof definition>`, where `Client<typeof config>` would depend on itself.
