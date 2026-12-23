import type * as Forms from "@repo/forms-contract/site";
import type { Invitation, Member, Permission, Session } from "@repo/permissions";

export {
  permissions,
  type Invitation,
  type Member,
  type Permission,
  type Session,
} from "@repo/permissions";

type Editable<T> = { -readonly [Key in keyof T]: Editable<T[Key]> };
export type Control = Forms.Control;
export type Question = Editable<Forms.Question>;
export type Draft = Editable<Forms.Draft>;
export type DraftResult = Editable<Forms.DraftResult>;
export type PublishResult = Editable<Forms.PublishResult>;
export type FormSummary = Editable<Forms.FormSummary>;
export type InboxItem = Editable<Forms.InboxItem>;
export type InboxQuery = Forms.InboxQuery;
export type InboxPage = Editable<Forms.InboxPage>;
export type SubmissionDetail = Editable<Forms.SubmissionDetail>;

type SignIn = { email: string; password: string };
type AcceptInvitation = { token: string; name: string; password: string };
type Invite = { email: string; permissions: Permission[] };
type StaffInput =
  | SignIn
  | AcceptInvitation
  | Invite
  | Pick<Invite, "permissions">
  | Draft
  | Pick<Draft, "version">
  | Forms.InboxChange;

export class StaffError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Studio request failed (HTTP ${status}).`);
    this.status = status;
  }
}

function segment(id: string) {
  if (!id || id === "." || id === "..") throw new Error("Invalid resource identifier");
  return encodeURIComponent(id);
}

export function createStaffClient(base: URL) {
  async function send(path: string, method: string, body?: StaffInput) {
    const response = await fetch(new URL(path, base), {
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      method,
      headers: { "Content-Type": "application/json" },
      body: body ? JSON.stringify(body) : null,
    });
    if (!response.ok) throw new StaffError(response.status);
    return response;
  }

  async function request<T>(path: string, method = "GET", body?: StaffInput): Promise<T> {
    return (await send(path, method, body)).json();
  }

  return {
    async session() {
      try {
        return await request<Session>("session");
      } catch (error) {
        if (error instanceof StaffError && error.status === 401) return null;
        throw error;
      }
    },
    signIn(input: SignIn) {
      return request<Session>("session", "POST", input);
    },
    async signOut() {
      await send("session", "DELETE");
    },
    accept(input: AcceptInvitation) {
      return request<Session>("invitations/accept", "POST", input);
    },
    team() {
      return request<{ members: Member[]; invitations: Invitation[] }>("team");
    },
    invite(input: Invite) {
      return request<{ token: string }>("invitations", "POST", input);
    },
    async cancelInvite(id: string) {
      await send("invitations/" + segment(id), "DELETE");
    },
    async removeMember(id: string) {
      await send("team/" + segment(id), "DELETE");
    },
    async updateMember(id: string, permissions: Permission[]) {
      await send("team/" + segment(id), "PUT", { permissions });
    },
    inbox(query: InboxQuery = {}) {
      const params = new URLSearchParams();
      for (const [key, value] of Object.entries(query)) if (value) params.set(key, value);
      return request<InboxPage>("inbox?" + params);
    },
    open(receipt: string) {
      return request<SubmissionDetail>("submissions/" + segment(receipt));
    },
    async mark(receipt: string, change: Forms.InboxChange) {
      await send("inbox/" + segment(receipt), "PATCH", change);
    },
    retry(receipt: string) {
      return request<{ retried: boolean }>("submissions/" + segment(receipt) + "/retry", "POST");
    },
    forms() {
      return request<FormSummary[]>("forms");
    },
    draft(id: string) {
      return request<Draft>("forms/" + segment(id) + "/draft");
    },
    saveDraft(id: string, draft: Draft) {
      return request<DraftResult>("forms/" + segment(id) + "/draft", "PUT", draft);
    },
    publish(id: string, version: number) {
      return request<PublishResult>("forms/" + segment(id) + "/publish", "POST", { version });
    },
  };
}

export type StaffClient = ReturnType<typeof createStaffClient>;
