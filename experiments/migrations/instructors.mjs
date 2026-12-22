import { WorkerEntrypoint } from "cloudflare:workers"

const key = (s) => s.trim().normalize("NFC").replace(/\s+/gu, " ").toLowerCase()

export default class Site extends WorkerEntrypoint {
  matchInstructors(names, directory) {
    return names.map((name) => {
      const matches = directory.filter(({ aliases }) =>
        aliases.some((alias) => key(alias) === key(name)),
      )
      return matches.length === 1 ? matches[0].id : null
    })
  }
}
