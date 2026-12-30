---
"pakshi": patch
---

Saved selections now read as strings or readonly lists of strings. Filters and reports accept earlier choices. New assignments still use the options you declare. Import `currentOption` from `pakshi` on the server or `pakshi/react` in a component. Before using a saved value as a key in a lookup for current options, call `currentOption(options, value)` and handle `undefined` when the choice is absent or no longer offered.
