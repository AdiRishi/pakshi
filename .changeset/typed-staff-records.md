---
"pakshi": minor
"@pakshi/runtime": minor
"@pakshi/staff": minor
"@pakshi/cli": minor
---

`startSite<typeof config>()` and `createStaffClient<typeof config>(base, headers)` know the site's own collections. `staff.page("data", "bookings")` then has the type of every field in the rows it lists and in the values it takes. A wrong collection or field is a type error.

`create` and `update` on a page now answer with `row`, as `list` returns it, instead of only an `id`. So a test or a script can go on with the new `version`. A module's own page returns `row` the same way.
