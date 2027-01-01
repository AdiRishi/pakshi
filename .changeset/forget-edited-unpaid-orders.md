---
"@pakshi/cli": patch
---

The nightly cleanup deletes all abandoned checkouts after 30 days again. It used to stop at an unpaid order that staff had edited, for example after they recorded money that never came. That order and the checkouts after it then kept names and addresses. The next nightly run deletes them.
