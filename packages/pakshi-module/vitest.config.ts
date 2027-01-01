import { moduleTests } from "@repo/testing/workers";
import { defineConfig } from "vitest/config";

const runtime = moduleTests({
  miniflare: {
    r2Buckets: ["FILES"],
    outboundService: "printer",
    workers: [
      {
        name: "printer",
        modules: true,
        r2Buckets: ["FILES"],
        script: `export default {
          async fetch(request, env) {
            const order = request.method === "POST" && request.url === "https://printer.example/tickets";
            if (!order) return new Response(null, { status: 404 });
            await env.FILES.put(request.headers.get("X-Ticket"), "printed");
            return new Response(null, { status: 202 });
          }
        }`,
      },
    ],
  },
});

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "package",
          isolate: false,
          include: ["tests/*.test.ts", "tests/unit/*.test.ts", "tests/promise/*.test.ts"],
        },
      },
      { ...runtime, test: { ...runtime.test, name: "worker", isolate: false } },
    ],
  },
});
