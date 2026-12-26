// The Worker of `front.ts`.
import { answerBindings } from "@repo/cloud-projects/testing/bindings";

interface Bindings {
  readonly EDGE: Fetcher;
  readonly BUILDS: R2Bucket;
  readonly DIRECTORY: KVNamespace;
  readonly KEY: string;
}

export default {
  async fetch(request, { EDGE, BUILDS, DIRECTORY, KEY }) {
    const address = request.headers.get("Pakshi-Try-Url");
    if (address === null || request.headers.get("Pakshi-Try-Key") !== KEY)
      return new Response("Not found", { status: 404 });
    const asked = new Request(address, request);
    const answer =
      (await answerBindings(asked, { builds: BUILDS, directory: DIRECTORY })) ??
      (await EDGE.fetch(asked, { redirect: "manual" }));
    const marked = new Response(answer.body, answer);
    marked.headers.set("Pakshi-Try-Front", "1");
    return marked;
  },
} satisfies ExportedHandler<Bindings>;
