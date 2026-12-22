import assert from "node:assert/strict"
import test from "node:test"
import { seedStaff, setup } from "./fixture.mjs"

async function join(host, user, org, role) {
  const id = crypto.randomUUID()
  await host.db
    .prepare(
      "INSERT INTO member(id,organizationId,userId,role,createdAt) VALUES(?,?,?,?,CURRENT_TIMESTAMP)",
    )
    .bind(id, org, user, role)
    .run()
  return id
}

async function signIn(host, name, role) {
  const email = name + "@example.test"
  await seedStaff(host, name, email)
  const membership = await join(host, name, "training", role)
  const session = await host.login(email)
  return { session, membership }
}

async function create(host, session, org = "training") {
  const response = await host.send("/organizations/" + org + "/projects", {
    ...session,
    body: {},
  })
  assert.equal(response.status, 201)
  return (await response.json()).id
}

test("a company keeps its sites through staff changes", async (t) => {
  const { managed: host } = await setup(t)
  await host.db.exec(
    "INSERT INTO organization(id,name,slug,createdAt) VALUES ('training','Training','training',CURRENT_TIMESTAMP),('agency','Agency','agency',CURRENT_TIMESTAMP);",
  )
  const owner = await signIn(host, "owner", "owner")
  const manager = await signIn(host, "manager", "admin")
  const team = []
  for (const name of ["priya", "asha", "dev", "kiran", "raj"]) {
    const person = await signIn(host, name, "member")
    team.push({ ...person, site: await create(host, person.session) })
  }
  const [priya, asha] = team
  const permission = async (person, site) =>
    (await host.send("/projects/" + site + "/can-deploy", person.session))
      .status

  await t.test(
    "each creator can deploy their own site and the manager can deploy all five",
    async () => {
      for (const person of team) {
        assert.equal(await permission(person, person.site), 200)
        assert.equal(await permission(manager, person.site), 200)
        assert.equal(await permission(owner, person.site), 200)
        for (const colleague of team)
          if (colleague !== person)
            assert.equal(await permission(colleague, person.site), 403)
      }
    },
  )

  await join(host, priya.session.id, "agency", "owner")
  await t.test(
    "creating a project requires a choice when two organizations could own it",
    async () => {
      const response = await host.send("/projects", {
        ...priya.session,
        body: {},
      })
      assert.equal(response.status, 409)
    },
  )
  const client = await create(host, priya.session, "agency")
  await t.test(
    "owning another organization grants no extra rights in this company",
    async () => {
      const active = await host.send("/api/auth/organization/set-active", {
        ...priya.session,
        body: { organizationId: "agency" },
      })
      assert.equal(active.status, 200)
      assert.equal(await permission(priya, client), 200)
      assert.equal(await permission(priya, asha.site), 403)
      assert.equal(await permission(manager, client), 403)
      const response = await host.send("/organizations/agency/projects", {
        ...manager.session,
        body: {},
      })
      assert.equal(response.status, 403)
    },
  )

  await t.test(
    "removing a creator ends deployment access in their existing session while the company keeps control",
    async () => {
      const response = await host.send("/api/auth/organization/remove-member", {
        ...manager.session,
        body: { organizationId: "training", memberIdOrEmail: priya.membership },
      })
      assert.equal(response.status, 200)
      assert.equal(await permission(priya, priya.site), 403)
      assert.equal(await permission(manager, priya.site), 200)
      assert.equal(await permission(priya, client), 200)
    },
  )

  await t.test(
    "a replacement can take over one site without gaining the other sites",
    async () => {
      await host.db
        .prepare("INSERT INTO project_admins VALUES (?,?)")
        .bind(priya.site, asha.membership)
        .run()
      assert.equal(await permission(asha, priya.site), 200)
      assert.equal(await permission(asha, team[2].site), 403)
    },
  )

  await t.test(
    "rejoining with the same account does not recover previous site grants",
    async () => {
      await join(host, priya.session.id, "training", "member")
      assert.equal(await permission(priya, priya.site), 403)
      assert.equal(
        await permission(priya, await create(host, priya.session)),
        200,
      )
    },
  )
})

async function personalAccount(host, name) {
  const email = name + "@example.test"
  await seedStaff(host, name, email)
  await host.db
    .prepare(
      "INSERT INTO organization(id,name,slug,createdAt) VALUES (?,?,?,CURRENT_TIMESTAMP)",
    )
    .bind(name, name, name)
    .run()
  await join(host, name, name, "owner")
  return host.login(email)
}

test("a project changes hands only when a recipient claims it", async (t) => {
  const { managed: host } = await setup(t)
  const sender = await personalAccount(host, "priya")
  const client = await personalAccount(host, "abhyas")
  const other = await personalAccount(host, "asha")
  const permission = async (session, id, action = "deploy") =>
    (await host.send("/projects/" + id + "/can-" + action, session)).status
  const offer = async (session, id) => {
    const response = await host.send("/projects/" + id + "/transfer", {
      ...session,
      body: {},
    })
    assert.equal(response.status, 200)
    return (await response.json()).code
  }
  const accept = (session, code, organization, keepDeveloper) =>
    host.send("/claim", {
      ...session,
      body: { code, organization, keepDeveloper },
    })
  const created = await host.send("/projects", { ...sender, body: {} })
  assert.equal(created.status, 201)
  const { id } = await created.json()
  const code = await offer(sender, id)
  assert.equal(await permission(sender, id), 200)
  assert.equal(await permission(client, id), 403)
  assert.equal((await accept(other, code, "abhyas")).status, 409)
  assert.equal((await accept(client, code, "abhyas")).status, 200)
  assert.equal(await permission(client, id), 200)
  assert.equal(await permission(sender, id, "preview"), 403)
  assert.equal(await permission(sender, id), 403)
  assert.equal((await accept(other, code, "asha")).status, 409)

  await t.test(
    "keeping the sender allows previews only on the selected project",
    async () => {
      const otherProject = await create(host, client, "abhyas")
      const draft = await create(host, sender, "priya")
      const link = await offer(sender, draft)
      assert.equal((await accept(client, link, "abhyas", true)).status, 200)
      assert.equal(await permission(sender, draft, "preview"), 200)
      assert.equal(await permission(sender, draft), 403)
      assert.equal(await permission(sender, otherProject, "preview"), 403)
    },
  )

  await t.test(
    "two eligible recipients cannot both claim a project",
    async () => {
      const draft = await create(host, sender, "priya")
      const link = await offer(sender, draft)
      const results = await Promise.all([
        accept(client, link, "abhyas"),
        accept(other, link, "asha"),
      ])
      assert.deepEqual(results.map((r) => r.status).sort(), [200, 409])
      assert.equal(await permission(client, draft), results[0].ok ? 200 : 403)
      assert.equal(await permission(other, draft), results[1].ok ? 200 : 403)
    },
  )
  await t.test(
    "a superseded or expired claim leaves the sender in control",
    async () => {
      const draft = await create(host, sender, "priya")
      const stale = await offer(sender, draft)
      const current = await offer(sender, draft)
      assert.equal((await accept(client, stale, "abhyas")).status, 409)
      await host.db
        .prepare("UPDATE projects SET expires=unixepoch() WHERE id=?")
        .bind(draft)
        .run()
      assert.equal((await accept(client, current, "abhyas")).status, 409)
      assert.equal(await permission(sender, draft), 200)
    },
  )
  await t.test(
    "a claim link stops working when the sender leaves the owning organization",
    async () => {
      const draft = await create(host, sender, "priya")
      const link = await offer(sender, draft)
      await join(host, other.id, "priya", "owner")
      const leave = await host.send("/api/auth/organization/leave", {
        ...sender,
        body: { organizationId: "priya" },
      })
      assert.equal(leave.status, 200)
      assert.equal((await accept(client, link, "abhyas")).status, 409)
      assert.equal(await permission(other, draft), 200)
      assert.equal(await permission(client, draft), 403)
    },
  )
})
