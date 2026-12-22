import assert from "node:assert/strict"
import test from "node:test"
import { workers } from "./commits/fixture.mjs"
import { postgres } from "./commits/postgres.mjs"

test("a D1 batch of separate versioned writes can move a booking into a full class", async (t) => {
  const { db, exec, rows } = await workers(t)
  await exec("UPDATE sessions SET remaining=0,version=2 WHERE id='fri'")
  await db.batch([
    db.prepare(
      "UPDATE sessions SET remaining=1,version=2 WHERE id='mon' AND version=1",
    ),
    db.prepare(
      "UPDATE sessions SET remaining=0,version=2 WHERE id='fri' AND version=1",
    ),
    db.prepare(
      "UPDATE bookings SET session_id='fri',version=2 WHERE id='b1' AND version=1",
    ),
  ])
  assert.deepEqual(
    await rows("SELECT session_id FROM bookings WHERE id='b1'"),
    [{ session_id: "fri" }],
  )
})

test("the Site Worker sends a conditional transfer to the Runtime Worker", async (t) => {
  const { load, move, rows } = await workers(t)
  const original = await load("b1")
  assert.equal(await move(original, "move-asha"), "committed")
  assert.deepEqual(
    await rows("SELECT session_id FROM bookings WHERE id='b1'"),
    [{ session_id: "fri" }],
  )
  assert.deepEqual(
    await rows("SELECT id,remaining FROM sessions ORDER BY id"),
    [
      { id: "fri", remaining: 0 },
      { id: "mon", remaining: 1 },
      { id: "tue", remaining: 0 },
    ],
  )
})

const seats = "SELECT id,remaining FROM sessions ORDER BY id"
const bookings = "SELECT id,session_id FROM bookings ORDER BY id"
const originalSeats = [
  { id: "fri", remaining: 1 },
  { id: "mon", remaining: 0 },
  { id: "tue", remaining: 0 },
]
const originalBookings = [
  { id: "b1", session_id: "mon" },
  { id: "b2", session_id: "tue" },
]

for (const [name, open] of [
  ["D1", workers],
  ["Postgres", postgres],
]) {
  test(`${name} a failed transfer keeps the original seat when someone else fills the class`, async (t) => {
    const { load, move, rows, exec } = await open(t)
    const original = await load("b1")
    await exec("UPDATE sessions SET remaining=0,version=2 WHERE id='fri'")
    assert.equal(await move(original, "move-asha"), "conflict")
    assert.deepEqual(await rows(seats), [
      { id: "fri", remaining: 0 },
      { id: "mon", remaining: 0 },
      { id: "tue", remaining: 0 },
    ])
    assert.deepEqual(await rows(bookings), originalBookings)
  })

  test(`${name} only one transfer can take Friday's last seat`, async (t) => {
    const { load, move, rows } = await open(t)
    const [asha, priya] = await Promise.all([load("b1"), load("b2")])
    const outcomes = await Promise.all([
      move(asha, "move-asha"),
      move(priya, "move-priya"),
    ])
    assert.deepEqual([...outcomes].sort(), ["committed", "conflict"])
    const ashaWon = outcomes[0] === "committed"
    assert.deepEqual(await rows(bookings), [
      { id: "b1", session_id: ashaWon ? "fri" : "mon" },
      { id: "b2", session_id: ashaWon ? "tue" : "fri" },
    ])
    assert.deepEqual(await rows(seats), [
      { id: "fri", remaining: 0 },
      { id: "mon", remaining: ashaWon ? 1 : 0 },
      { id: "tue", remaining: ashaWon ? 0 : 1 },
    ])
  })

  test(`${name} checks membership even though the transfer does not edit it`, async (t) => {
    const { load, move, rows, exec } = await open(t)
    const original = await load("b1")
    await exec("UPDATE members SET active=0,version=2 WHERE id='asha'")
    assert.equal(await move(original, "move-asha"), "conflict")
    assert.deepEqual(await rows(seats), originalSeats)
    assert.deepEqual(await rows(bookings), originalBookings)
  })

  test(`${name} an identical retry gets its result back and changing the request is rejected`, async (t) => {
    const { load, move, rows } = await open(t)
    const original = await load("b1")
    const other = await load("b2")
    assert.deepEqual(
      await Promise.all([move(original, "move"), move(original, "move")]),
      ["committed", "committed"],
    )
    assert.equal(await move(original, "move"), "committed")
    assert.equal(await move(other, "move"), "key-conflict")
    assert.deepEqual(
      await rows("SELECT id,version FROM sessions ORDER BY id"),
      [
        { id: "fri", version: 2 },
        { id: "mon", version: 2 },
        { id: "tue", version: 1 },
      ],
    )
  })

  test(`${name} a failed write rolls back the move and its receipt`, async (t) => {
    const { load, move, rows, exec } = await open(t)
    const original = await load("b1")
    await exec(
      "CREATE UNIQUE INDEX same_remaining ON sessions((1)) WHERE (id='mon' AND remaining=1) OR id='tue'",
    )
    await assert.rejects(move(original, "move-asha"), /unique/i)
    assert.deepEqual(await rows(seats), originalSeats)
    assert.deepEqual(await rows(bookings), originalBookings)
    await exec("DROP INDEX same_remaining")
    assert.equal(await move(original, "move-asha"), "committed")
  })
}

test("D1 rolls back a write silently skipped by a trigger", async (t) => {
  const { load, move, rows, exec } = await workers(t)
  const original = await load("b1")
  await exec(
    "CREATE TRIGGER skip_update BEFORE UPDATE ON sessions WHEN old.id='mon' BEGIN SELECT RAISE(IGNORE); END",
  )
  await assert.rejects(move(original, "move-asha"), /constraint/i)
  assert.deepEqual(await rows(seats), originalSeats)
  assert.deepEqual(await rows(bookings), originalBookings)
})

test("checking the results of an empty list cannot protect a new booking", async (t) => {
  const { assign, load, rows } = await workers(t)
  const matches = "SELECT id FROM bookings WHERE session_id='fri'"
  const friday = await Promise.all([rows(matches), rows(matches)])
  assert.deepEqual(friday, [[], []])
  const [asha, priya] = await Promise.all([load("b1"), load("b2")])
  const outcomes = await Promise.all([
    assign(asha.booking, "fri", "empty-asha"),
    assign(priya.booking, "fri", "empty-priya"),
  ])
  assert.deepEqual(outcomes, ["committed", "committed"])
  assert.equal((await rows(matches)).length, 2)
})
