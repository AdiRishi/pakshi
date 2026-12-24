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

type Shop = Pick<StaffServices, "commerce" | "orders" | "payments" | "orderUrl">;

export function staff(shop: Shop, bindings = runtime) {
  return (request: Request) =>
    handleStaff(request, bindings, {
      ...shop,
      config: {
        commerce: { id: "commerce" },
        orders: { id: "orders", path: "/orders" },
        payments: {
          id: "payments",
          presentation: "hosted",
          returnPath: "/checkout",
          offers: {},
          tax: { mode: "inclusive", rates: {} },
        },
      },
      operations: {
        permissions: [{ id: "notes.read", label: "Read notes" }],
        find: () => null,
        run: () => Effect.die("No operation was found."),
      },
      content: undefined,
      media: undefined,
      workflows: undefined,
      initialize: Effect.succeed("walks"),
      handleSchema: async () => new Response(null, { status: 404 }),
    });
}

export async function studio(shop: Shop, permissions?: string[]) {
  await initializeStaff(env.DB);
  const send = staff(shop, standalone);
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
  if (permissions) {
    const invite = await api.invite({ email: "member@example.com", permissions });
    await api.signOut();
    await api.accept({ token: invite.token, name: "Kim", password });
  }
  return api;
}
