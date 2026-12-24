---
"@pakshi/cli": patch
---

`pakshi deploy` and `pakshi publish` print the site's addresses last, after the list of what needs attention. After a first deployment that didn't finish, other commands say to deploy again or to remove what exists with `pakshi destroy`. Studio on a deployed site no longer has a Workflows page if the site has no workflows.
