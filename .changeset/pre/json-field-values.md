---
"pakshi": patch
---

`field.json<T>()` now uses `T` only to check what your code writes. Records, including the result of `create`, and handler inputs return `Json`. Import `type Json` from `pakshi` and check the shape before reading properties or passing the value to a typed write. See the example in `pakshi/docs/actions.md`. Existing JSON stays unchanged.
