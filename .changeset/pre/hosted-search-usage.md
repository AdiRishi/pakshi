---
"@pakshi/cli": patch
---

Update Pakshi Cloud and redeploy sites with the updated Runtime to count remote search requests on the host. Each request stays with the organization that owned the site when it started. Searches keep local matches while ownership changes or the host cannot confirm it. Older Runtime uploads can leave gaps in these counts.
