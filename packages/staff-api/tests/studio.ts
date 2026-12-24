import { createStaffClient } from "@pakshi/staff";
import { initializeStaff } from "@repo/staff-directory";
import { env } from "cloudflare:workers";
import * as Effect from "effect/Effect";
import { onTestFinished, vi } from "vitest";

import { handleStaff, type StaffBindings, type StaffServices } from "../src/index.ts";

declare global {
  namespace Cloudflare {
    interface Env {
      DB: D1Database;
    }
  }
}

const origin = "https://studio.example.com";
export const operator = { Authorization: "Bearer test-staff" };
const runtime: StaffBindings = { DB: env.DB, STAFF_TOKEN: "test-staff" };
export const standalone: StaffBindings = {
  ...runtime,
  STAFF_SECRET: crypto.randomUUID(),
  STAFF_PROJECT: "walks",
  STAFF_ORIGIN: origin,
};

type Operations = StaffServices["operations"];

export function staff(operations: Operations, bindings = runtime) {
  return (request: Request) =>
    handleStaff(request, bindings, {
      operations,
      config: {
        modules: ["payments", "orders", "commerce"].map((id) => ({
          id,
          runtime: `@pakshi/${id}-runtime`,
          options: {},
        })),
      },
      workflows: undefined,
      recovery: undefined,
      initialize: Effect.succeed("walks"),
      handleSchema: async () => new Response(null, { status: 404 }),
    });
}

export async function studio(operations: Operations, permissions: string[]) {
  await initializeStaff(env.DB);
  const send = staff(operations, standalone);
  const invitation = await send(
    new Request(origin + "/bootstrap", {
      method: "POST",
      headers: operator,
      body: JSON.stringify({ email: "owner@example.com" }),
    }),
  );
  let cookie = "";
  vi.stubGlobal("fetch", async (url: URL, init: RequestInit) => {
    const request = new Request(url, init);
    request.headers.set("Origin", origin);
    request.headers.set("Cookie", cookie);
    const response = await send(request);
    if (response.headers.has("Set-Cookie")) {
      cookie = response.headers
        .getSetCookie()
        .map((line) => line.split(";")[0])
        .join("; ");
    }
    return response;
  });
  onTestFinished(() => {
    vi.unstubAllGlobals();
  });
  const api = createStaffClient(new URL(origin));
  const { token } = await invitation.json<{ token: string }>();
  const password = "a long enough password";
  await api.accept({ token, name: "Alex", password });
  const invite = await api.invite({ email: "member@example.com", permissions });
  await api.signOut();
  await api.accept({ token: invite.token, name: "Kim", password });
  return api;
}
