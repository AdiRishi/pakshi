---
"@pakshi/cli": patch
"pakshi": patch
---

Pakshi can now activate sites with staff access by branch. Update the SDK, CLI, and module SDK together. Before adding the first `staffScope` to an existing site, deploy the current definition with a compatible Runtime. Wait for `npx pakshi status` to show that release as live, then deploy the restriction. A new site can start with restrictions.

If deployment or rollback stops for access review, give the release number to a Studio owner. In the live Studio, open **Settings**, then **Team**, and choose **Review a release**. Check who gains or loses access. After approval, retry the deployment or rollback. New bookings can still arrive. Moving an existing booking to another branch or changing the branch directory can require another review.

Pakshi blocks incompatible Runtimes. If Pakshi cannot verify live restrictions, retry when the Runtime answers or deploy a compatible Runtime with the current restrictions.

When you return to a record or list in Studio, you see only the records you can still open.

This update also fixes a Runtime startup error in local development and site tests.
