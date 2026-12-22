import type Jobs from "./jobs.js"
import type { Wake } from "./jobs.js"

type Env = Record<Wake["target"], Service<Jobs>> & { SCHEDULES: D1Database }
type Schedule = { target: Wake["target"]; occurrence: number }

const week = 7 * 24 * 60 * 60 * 1000

export default {
  async scheduled(controller, env) {
    const { results } = await env.SCHEDULES.prepare(
      "SELECT target, occurrence FROM weekly WHERE occurrence <= ? ORDER BY occurrence LIMIT 10",
    )
      .bind(controller.scheduledTime)
      .all<Schedule>()
    const send = async ({ target, occurrence }: Schedule) => {
      await env[target].scheduleReport(occurrence)
      await env.SCHEDULES.prepare(
        "UPDATE weekly SET occurrence=? WHERE target=? AND occurrence=?",
      )
        .bind(occurrence + week, target, occurrence)
        .run()
    }
    await Promise.all([
      ...results.map(send),
      env.ABHYAS.notify(),
      env.SCHOOL.notify(),
    ])
  },
  async queue(batch, env) {
    await Promise.all(
      batch.messages.map(async (message) => {
        const { target } = message.body
        try {
          await env[target].runBatch()
          message.ack()
        } catch {
          message.retry()
        }
      }),
    )
  },
} satisfies ExportedHandler<Env, Wake>
