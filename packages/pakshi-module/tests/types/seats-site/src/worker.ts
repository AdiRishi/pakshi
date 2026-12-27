import type { ExecutionContext, Request as WorkerRequest } from "@cloudflare/workers-types";
import { joinApp } from "pakshi/app";

import { site } from "./site";

const { withPakshi } = joinApp({ site });

export default withPakshi({
  fetch(request: WorkerRequest, env: { BOX_OFFICE_HOURS: string }, _ctx: ExecutionContext) {
    if (new URL(request.url).pathname === "/hours") return new Response(env.BOX_OFFICE_HOURS);
    return new Response("Port Louis Theatre");
  },
});
