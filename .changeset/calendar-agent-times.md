---
"@pakshi/cli": patch
---

A browser agent that moves an event in a Studio calendar must now give a full date and time. A date alone used to move the event to midnight, and 25:00 moved it to the next day. The agent is also told at once when the clocks skip that time.
