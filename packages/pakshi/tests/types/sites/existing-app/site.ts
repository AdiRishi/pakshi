import { createServerFn } from "@tanstack/react-start";
import { defineSite, field, money, query } from "pakshi";
import { joinApp } from "pakshi/app";

const site = defineSite({
  name: "Harbour",
  timeZone: "Europe/London",
  languages: ["en"],
  accounts: { fields: { member: field.boolean({ default: false }) } },
  pages: { signIn: "/enter" },
  data: {},
});

declare module "pakshi" {
  interface Register {
    site: typeof site;
  }
}

export const member = query({
  signedIn: true,
  run: ({ account }) => (account.member ? account.userId : null),
});

export const membershipPrice = createServerFn().handler(async () => ({ price: money(25, "GBP") }));

interface Env {
  auth: {
    getSession(
      request: Request,
    ): Promise<{ id: string; email: string; emailVerified: boolean } | null>;
  };
}

const { withPakshi } = joinApp({ site });
export default withPakshi(
  {
    async fetch(_request: Request, _env: Env) {
      const person = await site.accounts.current();
      return Response.json(person?.email?.toLowerCase() ?? person?.userId);
    },
  },
  {
    visitor: (request, env) => env.auth.getSession(request),
  },
);

export async function onDeletion(userId: string) {
  await site.system.accounts.delete({ userId });
}

const maintenance = withPakshi(
  { fetch: () => new Response("Back soon", { status: 503 }) },
  { visitor: () => null },
);

export function maintenanceStatus(request: Request, env: Env) {
  return maintenance.fetch(request, env, {}).then((response) => response.status);
}
