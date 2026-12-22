import assert from "node:assert/strict"
import test from "node:test"
import { setup, seedStaff } from "./fixture.mjs"

const priya = "priya@example.test"
const owner = "owner@example.test"
const courses = "/studio/abhyas/courses"
const deploy = "/projects/abhyas/can-deploy"

async function grantEditor(host, userId) {
  await host.db
    .prepare("INSERT INTO site_editors VALUES ('abhyas',?,'coordinator-42')")
    .bind(userId)
    .run()
}

test("Abhyas identity on Workers and D1", async (t) => {
  const { managed, abhyas, preview, second, standalone, school, login } =
    await setup(t)
  await t.test(
    "a site with only auth signs users in without commerce or Studio",
    async () => {
      const member = await login.login(priya)
      assert.deepEqual(await (await login.send("/me", member)).json(), {
        id: member.id,
      })
      assert.equal((await login.send(courses, member)).status, 404)
      assert.equal(
        (
          await login.send("/checkout", {
            ...member,
            body: { offer: "printed-guide" },
          })
        ).status,
        404,
      )
      await login.send("/api/auth/sign-out", { ...member, body: {} })
      assert.equal((await login.send("/me", member)).status, 401)
    },
  )
  await seedStaff(managed, "staff-priya", priya)
  await seedStaff(managed, "staff-owner", owner)
  await grantEditor(managed, "staff-priya")
  await managed.db.batch([
    managed.db.prepare(
      "INSERT INTO organization(id,name,slug,createdAt) VALUES ('training','Training','training',CURRENT_TIMESTAMP)",
    ),
    managed.db
      .prepare(`INSERT INTO member(id,organizationId,userId,role,createdAt)
      VALUES ('admin','training','staff-owner','owner',CURRENT_TIMESTAMP)`),
    managed.db.prepare(
      "INSERT INTO projects(id,organization_id,created_by) VALUES ('abhyas','training','staff-owner')",
    ),
  ])
  const [editor, operator, buyer] = await Promise.all([
    managed.login(priya),
    managed.login(owner),
    abhyas.login(priya),
  ])

  await abhyas.db.batch([
    abhyas.db
      .prepare("INSERT INTO customers VALUES ('customer-7',?)")
      .bind(buyer.id),
    abhyas.db.prepare(
      "INSERT INTO recording_grants VALUES ('customer-7','yoga')",
    ),
  ])

  await t.test(
    "an organization owner can deploy and needs an explicit editor grant for course access",
    async () => {
      assert.equal((await managed.send(deploy, operator)).status, 200)
      assert.equal((await managed.send(courses, operator)).status, 403)
      const list = await managed.send("/api/auth/organization/list", operator)
      assert.deepEqual(
        (await list.json()).map((organization) => organization.id),
        ["training"],
      )
    },
  )

  await t.test(
    "a Studio editor can manage one site without organization or deployment rights",
    async () => {
      assert.equal((await managed.send(courses, editor)).status, 200)
      assert.equal(
        (await managed.send("/studio/other/courses", editor)).status,
        403,
      )
      assert.equal((await managed.send(deploy, editor)).status, 403)
    },
  )

  await t.test(
    "the site handler sees its own staff ID without management credentials",
    async () => {
      const response = await managed.send(courses, editor)
      assert.deepEqual(await response.json(), {
        actor: { staffId: "coordinator-42" },
        hasAuthDatabase: false,
        hasDirectorySecrets: false,
      })
    },
  )

  await t.test(
    "the same email signs in as two separate accounts in the staff and customer directories",
    async () => {
      assert.notEqual(buyer.id, editor.id)
      assert.equal((await managed.send(courses, buyer)).status, 401)
      assert.equal((await abhyas.send("/me", editor)).status, 401)
      assert.equal((await abhyas.send("/me", buyer)).status, 200)
      for (const session of [editor, buyer]) {
        assert.match(session.attributes, /httponly/i)
        assert.match(session.attributes, /secure/i)
        assert.doesNotMatch(session.attributes, /domain=/i)
      }
    },
  )

  await t.test(
    "a customer without a grant cannot use someone else's recording",
    async () => {
      const visitor = await abhyas.login("dev@example.test")
      assert.equal((await abhyas.send("/recordings/yoga", visitor)).status, 403)
      assert.equal((await abhyas.send("/recordings/yoga", buyer)).status, 200)
    },
  )

  await t.test(
    "a production session cannot open another site or its own preview",
    async () => {
      assert.equal((await preview.send("/me", buyer)).status, 401)
      assert.equal((await second.send("/me", buyer)).status, 401)
      const reviewer = await preview.login(priya)
      assert.notEqual(reviewer.id, buyer.id)
      assert.equal((await abhyas.send("/me", reviewer)).status, 401)
      assert.equal(
        (await preview.send("/recordings/yoga", reviewer)).status,
        403,
      )
      assert.equal((await abhyas.send("/recordings/yoga", buyer)).status, 200)
    },
  )

  await t.test(
    "removing one grant closes Studio on the next request and leaves purchases accessible",
    async () => {
      await managed.db
        .prepare("INSERT INTO site_editors VALUES ('other',?,'teacher-12')")
        .bind(editor.id)
        .run()
      await managed.db
        .prepare(
          "DELETE FROM site_editors WHERE site_id='abhyas' AND user_id=?",
        )
        .bind(editor.id)
        .run()
      const other = await managed.send("/studio/other/courses", editor)
      assert.equal((await other.json()).actor.staffId, "teacher-12")
      assert.equal((await managed.send(courses, editor)).status, 403)
      assert.equal((await managed.send("/me", editor)).status, 200)
      assert.equal((await abhyas.send("/recordings/yoga", buyer)).status, 200)
    },
  )

  await t.test(
    "a standalone site can use one D1 database for separate staff and customer sign-ins",
    async () => {
      const student = await school.login(priya)
      assert.equal(await standalone.code(priya), undefined)
      await seedStaff(standalone, "local-priya", priya)
      await grantEditor(standalone, "local-priya")
      const staff = await standalone.login(priya)
      assert.notEqual(student.id, staff.id)
      assert.equal((await standalone.send(courses, staff)).status, 200)
      assert.equal((await standalone.send(courses, student)).status, 401)
      assert.equal((await standalone.send(courses, editor)).status, 401)
      assert.equal((await school.send("/me", staff)).status, 401)
      assert.equal((await standalone.send(deploy, staff)).status, 404)
      assert.equal((await school.send("/me", student)).status, 200)
    },
  )

  await t.test(
    "losing an organization role disables deployment while the login remains valid",
    async () => {
      await managed.db
        .prepare(
          "DELETE FROM member WHERE organizationId='training' AND userId=?",
        )
        .bind(operator.id)
        .run()
      assert.equal((await managed.send(deploy, operator)).status, 403)
      assert.equal((await managed.send("/me", operator)).status, 200)
    },
  )

  await t.test(
    "the site origin cannot sign its editor out of the management host",
    async () => {
      const response = await managed.send("/api/auth/sign-out", {
        ...editor,
        body: {},
        from: "https://abhyas.localhost",
      })
      assert.equal(response.status, 403)
      assert.equal((await managed.send("/me", editor)).status, 200)
    },
  )

  await t.test(
    "signing out of Studio invalidates an old session without ending the customer session",
    async () => {
      assert.equal(
        (await managed.send("/api/auth/sign-out", { ...editor, body: {} }))
          .status,
        200,
      )
      assert.equal((await managed.send("/me", editor)).status, 401)
      assert.equal((await abhyas.send("/me", buyer)).status, 200)
    },
  )
})
