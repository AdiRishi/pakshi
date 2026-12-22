type RecordRef = { readonly id: string; readonly version: number }
type Session = RecordRef & { remaining: number }
type Booking = RecordRef & { sessionId: string; memberId: string }
type Member = RecordRef & { active: number }
type Snapshot = {
  booking: Booking
  source: Session
  target: Session
  member: Member
}
type Change = RecordRef &
  (
    | { collection: "sessions"; remaining: number }
    | { collection: "bookings"; session_id: string }
    | { collection: "members" }
  )
type Result = "committed" | "conflict" | "key-conflict"
interface Runtime {
  commit(key: string, changes: Change[]): Promise<Result>
}

export function siteData(runtime: Runtime) {
  return {
    batch() {
      const changes: Change[] = []
      return {
        members: {
          check({ id, version }: Member) {
            changes.push({ collection: "members", id, version })
          },
        },
        sessions: {
          update(
            { id, version }: Session,
            { remaining }: Pick<Session, "remaining">,
          ) {
            changes.push({ collection: "sessions", id, version, remaining })
          },
        },
        bookings: {
          update(
            { id, version }: Booking,
            { sessionId }: Pick<Booking, "sessionId">,
          ) {
            changes.push({
              collection: "bookings",
              id,
              version,
              session_id: sessionId,
            })
          },
        },
        commit(key: string) {
          return runtime.commit(key, changes)
        },
      }
    },
  }
}

export function move(
  data: ReturnType<typeof siteData>,
  { booking, source, target, member }: Snapshot,
  key: string,
) {
  if (!member.active) return "ineligible"
  if (source.id === target.id) return "already-enrolled"
  if (target.remaining < 1) return "full"

  const batch = data.batch()
  batch.members.check(member)
  batch.sessions.update(source, { remaining: source.remaining + 1 })
  batch.sessions.update(target, { remaining: target.remaining - 1 })
  batch.bookings.update(booking, { sessionId: target.id })
  return batch.commit(key)
}
