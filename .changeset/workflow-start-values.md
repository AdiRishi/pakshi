---
"pakshi": patch
---

Workflow starts now refuse selections outside the current options or count limits, including choices inside lists and blocks. Repeated choices count once. Workflow handlers receive empty lists for omitted optional lists and the address supplied at start. Check `address.lines` before using it because the caller can omit it.
