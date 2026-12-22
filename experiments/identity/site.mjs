import { WorkerEntrypoint } from "cloudflare:workers"

// Report what a site-authored handler receives in this test.
export default class Site extends WorkerEntrypoint {
  readCourses(actor) {
    return JSON.stringify({
      actor,
      hasAuthDatabase: "DB" in this.env,
      hasDirectorySecrets: "DIRECTORIES" in this.env,
    })
  }
}
