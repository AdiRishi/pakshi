import { type Current, currentSchema } from "@repo/cloud-contract";
import { projectSchema, routeSchema, type Pair, type Route } from "@repo/domains";
import { z } from "zod";

import { controlBase, ControlError } from "./http.ts";

export { cloudOrigin, ControlError } from "./http.ts";
export { createAccounts } from "./accounts.ts";

/** What the operator of a Pakshi Cloud does with one project. Everybody else uses `createAccounts`. */
export function createControl(
  url: string,
  token: string,
  send = (request: Request) => fetch(request),
) {
  const base = controlBase(url);
  async function request(project: string, path: string, init?: RequestInit) {
    const endpoint = new URL(`/projects/${projectSchema.parse(project)}${path}`, base);
    const headers = new Headers(init?.headers);
    headers.set("Authorization", `Bearer ${token}`);
    const attempt = () => send(new Request(endpoint, { ...init, headers, redirect: "manual" }));
    let response = await attempt();
    // A new workers.dev address can return a Cloudflare error page on one edge after setup succeeds on another.
    if ((init?.method ?? "GET") === "GET") {
      for (let delay = 250; delay <= 4000; delay *= 2) {
        const missingWorker =
          response.status === 404 && response.headers.get("Content-Type")?.startsWith("text/html");
        if (!missingWorker && response.status < 500) break;
        await response.body?.cancel();
        await new Promise((resolve) => setTimeout(resolve, delay));
        response = await attempt();
      }
    }
    if (!response.ok) {
      const plain = response.headers.get("Content-Type")?.startsWith("text/plain");
      const text = await response.text();
      throw new ControlError(
        response.status,
        plain ? text : `Pakshi Cloud request failed (HTTP ${response.status}).`,
      );
    }
    return response;
  }
  return {
    async current(project: string): Promise<Current> {
      const response = await request(project, "");
      return currentSchema.parse(await response.json());
    },
    /** The domains that this project's customer has connected. */
    async domains(project: string) {
      const response = await request(project, "/domains");
      return z.array(z.string()).parse(await response.json());
    },
    /** Reserves a domain for the project, and sends its visitors there. */
    async claimDomain(project: string, hostname: string) {
      await request(project, "/domains/" + hostname, { method: "PUT" });
    },
    async releaseDomain(project: string, hostname: string) {
      await request(project, "/domains/" + hostname, { method: "DELETE" });
    },
    /** Ends all access to a project that `by` has deleted, and takes its site offline. */
    async closeProject(project: string, by: string) {
      await request(project, "", { method: "DELETE", body: JSON.stringify({ by }) });
    },
    /** Deletes up to a hundred workflow runs of a deleted project. */
    async deleteRuns(project: string, runs: readonly string[]) {
      await request(project, "/runs", { method: "DELETE", body: JSON.stringify(runs) });
    },
    /** Notes that nothing of a deleted project is left. */
    async finishDeletion(project: string) {
      await request(project, "/deletion", { method: "POST" });
    },
    /** Sends one of the deployment's requests to a Runtime, which may have no visitors yet. */
    runtime(project: string, { name, path }: { name: string; path: string }, init: RequestInit) {
      const headers = new Headers(init.headers);
      headers.set("Authorization", `Bearer ${token}`);
      const url = new URL(`/projects/${project}/runtimes/${name}${path}`, base);
      return send(new Request(url, { ...init, headers }));
    },
    /** Gives visitors this pair, all at once. Repeating it changes nothing. */
    async switchTo(project: string, pair: Pair): Promise<Route> {
      const response = await request(project, "/route", {
        method: "PUT",
        body: JSON.stringify(pair),
      });
      return routeSchema.parse(await response.json());
    },
  };
}
