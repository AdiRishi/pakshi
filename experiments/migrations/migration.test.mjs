import assert from "node:assert/strict"
import test from "node:test"
import { localD1, localPostgres } from "./databases.mjs"
import { migrate } from "./migrate.mjs"

const initial = [
  {
    owner: "identity",
    revision: 1,
    statements: [
      "CREATE TABLE identity_customers (id TEXT PRIMARY KEY, name TEXT NOT NULL)",
    ],
  },
  {
    owner: "module-7",
    revision: 1,
    statements: [
      "CREATE TABLE m7_reservations (id TEXT PRIMARY KEY, customer_id TEXT NOT NULL, status TEXT NOT NULL)",
      "CREATE INDEX m7_customer ON m7_reservations(customer_id)",
    ],
  },
  {
    owner: "site",
    revision: 1,
    statements: [
      "CREATE TABLE site_requests (reservation_id TEXT PRIMARY KEY, reference TEXT NOT NULL)",
      "CREATE TABLE site_courses (id TEXT PRIMARY KEY, title TEXT NOT NULL)",
    ],
  },
]

const reservations = {
  owner: "module-7",
  revision: 2,
  statements: ["ALTER TABLE m7_reservations ADD COLUMN room TEXT"],
}
const details = {
  owner: "site",
  revision: 2,
  statements: [
    "ALTER TABLE site_requests ADD COLUMN dietary_requirements TEXT",
    "CREATE INDEX site_reference ON site_requests(reference)",
  ],
}
const release = [...initial, reservations, details]
const incompatible = {
  owner: "site",
  revision: 3,
  statements: [
    "ALTER TABLE site_requests ADD COLUMN external_reference TEXT",
    "CREATE UNIQUE INDEX site_unique_reference ON site_requests(reference)",
  ],
}

const oldRead = `SELECT r.id AS booking_id, r.status AS booking_status,
    c.name AS customer_name, s.reference AS request_reference
  FROM m7_reservations r JOIN identity_customers c ON r.customer_id = c.id
  JOIN site_requests s ON s.reservation_id = r.id ORDER BY r.id`

for (const [label, open] of [
  ["D1", localD1],
  ["Postgres", localPostgres],
]) {
  test(`${label} detects a successful migration that breaks the previous booking form`, async (t) => {
    const db = await open()
    t.after(() => db.close())
    await migrate(db, initial)
    await db.apply([
      "INSERT INTO identity_customers VALUES ('c1','Priya')",
      "INSERT INTO m7_reservations (id,customer_id,status) VALUES ('b1','c1','pending')",
      "INSERT INTO site_requests (reservation_id,reference) VALUES ('b1','March')",
    ])
    await migrate(db, [...release, incompatible])
    const previousForm = [
      "INSERT INTO m7_reservations (id,customer_id,status) VALUES ('b2','c1','pending')",
      "INSERT INTO site_requests (reservation_id,reference) VALUES ('b2','March')",
    ]
    await assert.rejects(db.apply(previousForm), /unique/i)
  })

  test(`${label} resumes a partial upgrade and keeps live edits through a code rollback`, async (t) => {
    const db = await open()
    t.after(() => db.close())
    await migrate(db, initial)
    await db.apply([
      "INSERT INTO identity_customers VALUES ('c1', 'Priya')",
      "INSERT INTO m7_reservations (id, customer_id, status) VALUES ('b1','c1','pending'), ('b2','c1','pending')",
      "INSERT INTO site_requests (reservation_id, reference) VALUES ('b1','March'), ('b2','March')",
      "INSERT INTO site_courses (id, title) VALUES ('intro','First aid for teams')",
    ])

    await assert.rejects(migrate(db, [...release, incompatible]), /unique/i)
    assert.deepEqual(
      await db.rows("SELECT room FROM m7_reservations WHERE id = 'b1'"),
      [{ room: null }],
    )
    await assert.rejects(
      db.rows("SELECT external_reference FROM site_requests"),
      /column/i,
    )

    await db.apply([
      "INSERT INTO m7_reservations (id, customer_id, status) VALUES ('b3','c1','pending')",
      "INSERT INTO site_requests (reservation_id, reference) VALUES ('b3','April')",
      "UPDATE site_courses SET title = 'Workplace first aid' WHERE id = 'intro'",
    ])
    const fixed = {
      owner: "site",
      revision: 4,
      statements: [
        "ALTER TABLE site_requests ADD COLUMN external_reference TEXT",
      ],
    }
    const corrected = [...release, fixed]
    await migrate(db, corrected)
    await migrate(db, corrected)
    assert.deepEqual(await db.rows(oldRead), [
      {
        booking_id: "b1",
        booking_status: "pending",
        customer_name: "Priya",
        request_reference: "March",
      },
      {
        booking_id: "b2",
        booking_status: "pending",
        customer_name: "Priya",
        request_reference: "March",
      },
      {
        booking_id: "b3",
        booking_status: "pending",
        customer_name: "Priya",
        request_reference: "April",
      },
    ])
    await db.apply([
      "UPDATE m7_reservations SET room = 'North' WHERE id = 'b3'",
      "UPDATE site_requests SET dietary_requirements = 'Vegan' WHERE reservation_id = 'b3'",
    ])

    await db.apply([
      "UPDATE m7_reservations SET status = 'confirmed' WHERE id = 'b3'",
      "INSERT INTO m7_reservations (id, customer_id, status) VALUES ('b4','c1','pending')",
      "INSERT INTO site_requests (reservation_id, reference) VALUES ('b4','April')",
    ])
    assert.deepEqual(
      await db.rows(
        "SELECT external_reference FROM site_requests WHERE reservation_id = 'b4'",
      ),
      [{ external_reference: null }],
    )
    assert.deepEqual(await db.rows("SELECT title FROM site_courses"), [
      { title: "Workplace first aid" },
    ])
    assert.deepEqual(
      await db.rows(
        `SELECT r.status AS booking_status, r.room AS room, s.dietary_requirements AS diet
       FROM m7_reservations r JOIN site_requests s ON s.reservation_id = r.id WHERE r.id = 'b3'`,
      ),
      [{ booking_status: "confirmed", room: "North", diet: "Vegan" }],
    )
  })
}

test("a replaced migration is reported before later changes take effect", async (t) => {
  const db = await localD1()
  t.after(() => db.close())
  await migrate(db, initial)
  const changed = {
    ...initial[2],
    statements: ["CREATE TABLE replacement (id TEXT PRIMARY KEY)"],
  }
  await assert.rejects(
    migrate(db, [...initial.slice(0, 2), reservations, changed]),
    /Changed migration: site\/1/,
  )
  await assert.rejects(db.rows("SELECT room FROM m7_reservations"), /column/i)
})
