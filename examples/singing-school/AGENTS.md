# Working on Asha's Music Room

Read the [walkthrough and source guide](README.md) before changing bookings, payments or the register. Run `pnpm example singing-school` at the repository root for a fresh copy with students and staff invitations. Restart it after source edits. Run `pnpm check` in this folder for the build, tests and type checks.

- A parent can book for several singers. Keep the account that owns a booking separate from the name on the register. Use the school's Chennai day for class times.
- Keep capacity and attendance rules shared with [the booking package](../booking/README.md). When changing the register, check both roles. Omit payment data from the observer's report and enforce attendance permissions in the action.
- For paid classes and courses, check [the booking flow](src/timetable.ts) and [course access](src/courses.ts). A return URL cannot prove payment. Keep private files and call links out of public page data.

For Pakshi APIs, use [the workspace task guides](../../docs/what-to-use.mdx) or `node_modules/pakshi/llms.txt` with a packaged SDK.
