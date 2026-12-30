---
"pakshi": patch
---

Before running a handler, Pakshi checks the fields saved with the event. If a required field is missing or has changed shape, the job reports the field path and follows the usual retry rules. New defaults never replace missing answers. Extension handlers now receive the original collection name for published content and form submissions.
