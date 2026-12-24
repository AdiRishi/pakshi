import {
  accountEmailSchema,
  addressesSchema,
  bookmarkHeader,
  cloudProjectSchema,
  credentialInputSchema,
  deletionSchema,
  deploymentSchema,
  grantInputSchema,
  inspectionSchema,
  issuedCredentialSchema,
  lineSchema,
  loginChallengeSchema,
  loginRequestSchema,
  membershipInputSchema,
  organizationInvitationSchema,
  organizationMemberSchema,
  organizationSchema,
  registeredProjectSchema,
  projectInputSchema,
  projectInvitationSchema,
  projectMemberSchema,
  deploymentHeader,
  releaseSchema,
  sessionScopesSchema,
  storedFilesSchema,
  studioStaffSchema,
  visibleProjectSchema,
  type DomainChange,
  type ReleaseCommand,
} from "@repo/cloud-contract";
import { operatorSchema, projectSchema } from "@repo/domains";
import { HealthProblem } from "@repo/studio-contract";
import * as Schema from "effect/Schema";
import { z } from "zod";

import { cloudOrigin, ControlError } from "./http.ts";

const invitation = z.strictObject({
  token: z.string().regex(/^[a-f0-9]{64}$/u),
  expiresAt: z.int().positive(),
});

const decodeProblems = Schema.decodeUnknownSync(Schema.Array(HealthProblem));
const statusSchema = z.object({
  problems: z.unknown().transform((problems) => decodeProblems(problems)),
  deployment: deploymentSchema.nullable(),
});

/** The lines of an answer until it ends or breaks. Empty ones only keep the connection open. */
async function* lines(answer: Response) {
  const decoder = new TextDecoder();
  let rest = "";
  try {
    for await (const chunk of answer.body ?? []) {
      const parts = (rest + decoder.decode(chunk, { stream: true })).split("\n");
      rest = parts.pop() ?? "";
      yield* parts.filter(Boolean);
    }
  } catch {}
}

/** Reads the lines of an answer up to its result, and tells `report` each step. */
async function follow<S extends z.ZodType>(
  response: Response,
  schema: S,
  lost = "The connection to Pakshi Cloud ended early. Run the command again.",
  report: (line: string) => void = () => undefined,
): Promise<z.infer<S>> {
  for await (const text of lines(response)) {
    const line = lineSchema.parse(JSON.parse(text));
    if ("result" in line) return schema.parse(line.result);
    if ("error" in line) throw new Error(line.error);
    report(line.progress);
  }
  throw new Error(lost);
}

async function result<S extends z.ZodType>(response: Response, schema: S) {
  const parsed = schema.safeParse(await response.json().catch(() => null));
  if (!parsed.success) throw new ControlError(response.status, "Unexpected Pakshi Cloud response.");
  return parsed.data;
}

export function createAccounts(
  url: string,
  token?: string,
  send = (request: Request) => fetch(request),
) {
  const base = cloudOrigin(url);
  async function request(path: string, init?: RequestInit) {
    const headers = new Headers(init?.headers);
    if (token) headers.set("Authorization", "Bearer " + token);
    if (init?.body && !headers.has("Content-Type")) headers.set("Content-Type", "application/json");
    const response = await send(
      new Request(base + "/cloud" + path, {
        ...init,
        headers,
        redirect: "manual",
      }),
    );
    if (!response.ok) {
      const plain = response.headers.get("Content-Type")?.startsWith("text/plain");
      const message = plain && response.status < 500 ? await response.text() : "";
      throw new ControlError(
        response.status,
        message || `Pakshi Cloud request failed (HTTP ${response.status}).`,
      );
    }
    return response;
  }

  async function invited(response: Response) {
    const { token, expiresAt } = await result(response, invitation);
    return { link: loginLink("invite", token), expiresAt };
  }

  function loginLink(kind: "invite" | "reset", token: string) {
    const link = new URL("/cloud/login", base);
    link.hash = kind + "=" + encodeURIComponent(token);
    return link.href;
  }

  return {
    /** Invites somebody to have an account. Only the operator of this Cloud may. */
    async inviteAccount(email: string) {
      const response = await request("/auth/invitations", {
        method: "POST",
        body: JSON.stringify({ email: accountEmailSchema.parse(email) }),
      });
      return invited(response);
    },
    /** Lets somebody choose a new password. Only the operator of this Cloud may. */
    async resetPassword(email: string) {
      const response = await request("/auth/password-resets", {
        method: "POST",
        body: JSON.stringify({ email: accountEmailSchema.parse(email) }),
      });
      const { token } = await result(response, z.strictObject({ token: z.string().min(1) }));
      return loginLink("reset", token);
    },
    async inviteToProject(project: string, input: z.input<typeof projectInvitationSchema>) {
      const response = await request(`/projects/${projectSchema.parse(project)}/invitations`, {
        method: "POST",
        body: JSON.stringify(projectInvitationSchema.parse(input)),
      });
      return invited(response);
    },
    async inviteToOrganization(
      organization: string,
      input: z.input<typeof organizationInvitationSchema>,
    ) {
      const response = await request(
        `/organizations/${operatorSchema.parse(organization)}/invitations`,
        { method: "POST", body: JSON.stringify(organizationInvitationSchema.parse(input)) },
      );
      return invited(response);
    },
    async startLogin(input: z.input<typeof loginRequestSchema>) {
      const response = await request("/auth/device", {
        method: "POST",
        body: JSON.stringify(loginRequestSchema.parse(input)),
      });
      return result(response, loginChallengeSchema);
    },
    async scopes() {
      const response = await request("/auth/scopes");
      return response.status === 202 ? null : result(response, sessionScopesSchema);
    },
    async logout() {
      await request("/auth/session", { method: "DELETE" });
    },
    async organizations() {
      return result(await request("/organizations"), organizationSchema.array());
    },
    async createOrganization(organization: string) {
      const response = await request("/organizations", {
        method: "POST",
        body: JSON.stringify({ organization: projectSchema.parse(organization) }),
      });
      return result(response, organizationSchema.pick({ organization: true }));
    },
    async members(organization: string) {
      const response = await request(
        `/organizations/${operatorSchema.parse(organization)}/members`,
      );
      return result(response, organizationMemberSchema.array());
    },
    async setMember(organization: string, input: z.input<typeof membershipInputSchema>) {
      await request(`/organizations/${operatorSchema.parse(organization)}/members`, {
        method: "PUT",
        body: JSON.stringify(membershipInputSchema.parse(input)),
      });
    },
    async projects() {
      return result(await request("/projects"), visibleProjectSchema.array());
    },
    async createProject(input: z.input<typeof projectInputSchema>) {
      const response = await request("/projects", {
        method: "POST",
        body: JSON.stringify(projectInputSchema.parse(input)),
      });
      return result(response, cloudProjectSchema);
    },
    /** The build that visitors have, with its source. */
    async liveBuild(project: string) {
      const response = await request(`/projects/${projectSchema.parse(project)}/build`);
      return {
        bytes: await response.bytes(),
        deployment: Number(response.headers.get(deploymentHeader)),
      };
    },
    async inspect(project: string, reference?: string) {
      const search = reference === undefined ? "" : "?" + new URLSearchParams({ reference });
      const path = `/projects/${projectSchema.parse(project)}/inspection${search}`;
      return follow(await request(path), inspectionSchema);
    },
    /** The main address and the others. */
    async addresses(project: string) {
      const response = await request(`/projects/${projectSchema.parse(project)}/domains`);
      return follow(response, addressesSchema);
    },
    async changeDomain(project: string, change: DomainChange) {
      const response = await request(`/projects/${projectSchema.parse(project)}/domains`, {
        method: "POST",
        body: JSON.stringify(change),
      });
      return follow(response, addressesSchema);
    },
    /** Reads a project's data for a backup, one part at a time. */
    backup(project: string) {
      const base = `/projects/${projectSchema.parse(project)}/backup`;
      const bytes = ({ body }: Response) => {
        if (!body) throw new Error("Pakshi Cloud sent no data.");
        return body;
      };
      return {
        async mode() {
          return result(await request(base + "/mode"), z.enum(["production", "simulated"]));
        },
        async staff() {
          return result(await request(base + "/staff"), studioStaffSchema);
        },
        async moduleTables() {
          return result(await request(base + "/tables"), z.array(z.string()));
        },
        async exportDatabase(tables: readonly string[]) {
          const response = await request(base + "/database", {
            method: "POST",
            body: JSON.stringify(tables),
          });
          return {
            bookmark: response.headers.get(bookmarkHeader) ?? "",
            /** Which deployment was live once the data was exported. */
            deployment: Number(response.headers.get(deploymentHeader)),
            sql: bytes(response),
          };
        },
        async listFiles(prefix = "") {
          const search = new URLSearchParams({ prefix });
          return result(await request(`${base}/files?${search}`), storedFilesSchema);
        },
        async readFile(key: string) {
          try {
            return bytes(await request(`${base}/file?${new URLSearchParams({ key })}`));
          } catch (error) {
            if (error instanceof ControlError && error.status === 404) return null;
            throw error;
          }
        },
      };
    },
    /** What needs a person on the live site, with the messages for whoever deploys it. */
    async status(project: string) {
      const response = await request(`/projects/${projectSchema.parse(project)}/status`);
      return result(response, statusSchema);
    },
    /**
     * Deploys a build, or an earlier one again, and tells `report` each step. The deployment goes on
     * if the connection breaks.
     */
    async deploy(
      project: string,
      command: ReleaseCommand,
      build: Uint8Array<ArrayBuffer> | undefined,
      report: (line: string) => void,
    ) {
      const response = await request(`/projects/${projectSchema.parse(project)}/deployments`, {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream" },
        body: new Blob([JSON.stringify(command) + "\n", ...(build ? [build] : [])]),
      });
      return follow(
        response,
        releaseSchema,
        "The connection to Pakshi Cloud ended before the deployment did. It can go on without you. Use pakshi status to see how it ends.",
        report,
      );
    },
    /**
     * Deletes a project with all of its data, and tells `report` each step. It goes on if the
     * connection breaks.
     */
    async destroy(project: string, report: (line: string) => void) {
      return follow(
        await request(`/projects/${projectSchema.parse(project)}/deletion`, { method: "POST" }),
        deletionSchema,
        "The connection to Pakshi Cloud ended before the deletion did. It goes on without you. Run the command again to see how far it is.",
        report,
      );
    },
    async grants(project: string) {
      const response = await request(`/projects/${projectSchema.parse(project)}/grants`);
      return result(response, projectMemberSchema.array());
    },
    async grant(project: string, input: z.input<typeof grantInputSchema>) {
      const response = await request(`/projects/${projectSchema.parse(project)}/grants`, {
        method: "PUT",
        body: JSON.stringify(grantInputSchema.parse(input)),
      });
      return result(response, registeredProjectSchema);
    },
    async issueCredential(project: string, input: z.input<typeof credentialInputSchema>) {
      const response = await request(`/projects/${projectSchema.parse(project)}/credentials`, {
        method: "POST",
        body: JSON.stringify(credentialInputSchema.parse(input)),
      });
      return result(response, issuedCredentialSchema);
    },
    async revokeCredential(project: string, id: string) {
      await request(`/projects/${projectSchema.parse(project)}/credentials/${z.uuid().parse(id)}`, {
        method: "DELETE",
      });
    },
  };
}
