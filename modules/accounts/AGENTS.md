# Visitor accounts

- A [person on file](tests/integration/people.test.ts) can have purchases and staff-entered details before they can sign in. Preserve their customer ID when they join. On an invitation-only site, a saved address alone grants no access.
- Recheck [sign-in eligibility](src/people/may-sign-in.ts) when a code is used. The release or the person's status can change after the email went out. Blocking a person also prevents new accounts in their mailbox. [Other existing accounts](tests/integration/who-may-sign-in.test.ts) there can still sign in.
- With `join: "app"`, identify the user by the app's ID. [Two users can share an email address](../../apps/runtime/tests/integration/app-users.test.ts), and a user can have none.
