import handler from "@tanstack/react-start/server-entry";
import { DurableObject } from "cloudflare:workers";

import { withPakshi } from "./pakshi.gen";
import { site } from "./site";

interface Env {
  readonly NOTES: KVNamespace;
  readonly LETTERS: Queue<string>;
  readonly COUNTER: DurableObjectNamespace<Counter>;
}

/** The app's own live counter. */
export class Counter extends DurableObject {
  async add() {
    const { kv } = this.ctx.storage;
    const visits = (kv.get<number>("visits") ?? 0) + 1;
    kv.put("visits", visits);
    return visits;
  }
}

const greet = () =>
  site.data.home.get().then(
    ({ heading }) => heading,
    () => "The app's own greeting",
  );

export default withPakshi({
  async fetch(request, env) {
    const { pathname, searchParams } = new URL(request.url);
    if (pathname === "/visits") return Response.json(await env.COUNTER.getByName("all").add());
    if (pathname === "/letters") {
      await env.LETTERS.send(await request.text());
      return new Response("Sent");
    }
    if (pathname === "/last-night") return new Response(await env.NOTES.get("last-night"));
    if (pathname === "/greeting") return new Response(await greet());
    if (pathname === "/order") {
      const link = searchParams.get("order") ?? "";
      const order = await site.shop.orders.get({ link }).catch(() => null);
      return new Response(order ? "Your order" : "There is no such order");
    }
    if (pathname === "/robots.txt") return new Response("User-agent: *");
    return handler.fetch(request);
  },
  async scheduled(_, env) {
    await env.NOTES.put("last-night", `${await site.system.data.letters.count()} letters`);
  },
  async queue({ messages }) {
    for (const { body } of messages) await site.system.data.letters.create({ text: body });
  },
} satisfies ExportedHandler<Env, string>);
