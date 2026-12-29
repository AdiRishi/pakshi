import { moduleTests } from "@repo/testing/workers";
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "package",
          include: ["tests/*.test.ts", "tests/unit/*.test.ts", "tests/promise/*.test.ts"],
        },
      },
      moduleTests({
        miniflare: {
          r2Buckets: ["FILES"],
          outboundService: "printer",
          workers: [
            {
              name: "printer",
              modules: true,
              script: `export default {
                fetch(request) {
                  const order = request.method === "POST" && request.url === "https://printer.example/tickets";
                  return new Response(null, { status: order ? 202 : 404 });
                }
              }`,
            },
          ],
        },
      }),
    ],
  },
});
