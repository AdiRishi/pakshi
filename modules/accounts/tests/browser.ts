import { readVisitorCookie } from "@repo/definition/wire";
import type { Visitor } from "@repo/module/runtime";

const origin = "https://school.example";

interface Form {
  readonly action: string;
  readonly leaves: boolean;
  /** What the browser sends without anybody touching it. */
  readonly values: [name: string, value: string][];
}

export interface Page {
  readonly url: URL;
  readonly status: number;
  readonly headers: Headers;
  readonly html: string;
  readonly forms: readonly Form[];
}

const signs = new Map([
  ["&lt;", "<"],
  ["&gt;", ">"],
  ["&quot;", '"'],
  ["&#39;", "'"],
  ["&amp;", "&"],
]);
/** `HTMLRewriter` gives an attribute as it is written, and a browser reads it. */
const unescaped = (text: string) =>
  text.replaceAll(/&(?:lt|gt|quot|#39|amp);/gu, (sign) => signs.get(sign) ?? sign);

export async function textIn({ html }: Page, selector: string) {
  let text = "";
  await new HTMLRewriter()
    .on(selector, {
      text(chunk) {
        text += chunk.text;
      },
    })
    .transform(new Response(html))
    .text();
  return unescaped(text).replaceAll(/\s+/gu, " ").trim();
}

async function readForms(html: string) {
  const forms: Form[] = [];
  await new HTMLRewriter()
    .on("form", {
      element(form) {
        forms.push({
          action: form.getAttribute("action") ?? "",
          leaves: form.getAttribute("target") === "_top",
          values: [],
        });
      },
    })
    .on("form input", {
      element(input) {
        const type = input.getAttribute("type");
        const isOff = type === "checkbox" && !input.hasAttribute("checked");
        const name = input.getAttribute("name");
        if (name !== null && !isOff && type !== "file")
          forms.at(-1)?.values.push([name, unescaped(input.getAttribute("value") ?? "")]);
      },
    })
    .transform(new Response(html))
    .text();
  return forms;
}

type Serve = (request: Request, visitor: Visitor) => Promise<Response>;

/** A browser without JavaScript: it keeps cookies, follows redirects and sends forms. */
export class Browser {
  readonly #serve: Serve;
  readonly cookies = new Map<string, string>();
  /** What it asks for in `Accept-Language`. */
  language = "en";
  /** What it calls itself. */
  agent = "";
  readonly #address: string;
  constructor(serve: Serve, address: string) {
    this.#serve = serve;
    this.#address = address;
  }

  /** One request, without following where it leads. */
  async send(url: URL, init: RequestInit = {}) {
    const request = new Request(url, { ...init, redirect: "manual" });
    request.headers.set("Accept-Language", this.language);
    request.headers.set("User-Agent", this.agent);
    request.headers.set("Cookie", [...this.cookies].map((pair) => pair.join("=")).join("; "));
    if (request.method === "POST" && !request.headers.has("Origin"))
      request.headers.set("Origin", origin);
    const { headers } = request;
    const answer = await this.#serve(request, {
      session: readVisitorCookie(headers, "session", url),
      guest: readVisitorCookie(headers, "guest", url),
      preview: null,
      address: this.#address,
    });
    this.keep(answer.headers.getSetCookie());
    return answer;
  }

  /** Does what these `Set-Cookie` headers say. */
  keep(cookies: readonly string[]) {
    for (const cookie of cookies) {
      const [, name = "", value = ""] = /^([^=]+)=([^;]*)/u.exec(cookie) ?? [];
      if (cookie.includes("Max-Age=0;")) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
  }

  /** Stops where a redirect leaves Pakshi's own pages, because the site isn't there in a test. */
  async open(path: string, init: RequestInit = {}): Promise<Page> {
    const url = new URL(path, origin);
    const answer = await this.send(url, init);
    const next = answer.headers.get("Location");
    if (next !== null) {
      const to = new URL(next);
      if (to.origin === origin && to.pathname.startsWith("/pakshi/")) return this.open(next);
      return { url: to, status: answer.status, headers: answer.headers, html: "", forms: [] };
    }
    const html = await answer.text();
    const { status, headers } = answer;
    return { url, status, headers, html, forms: await readForms(html) };
  }

  /** Fills in the form that goes to an address, and presses its button. */
  submit(page: Page, action: string, typed: Readonly<Record<string, string | File>> = {}) {
    const form = page.forms.find((one) => one.action === action);
    if (!form) throw new Error(`There is no form for ${action} on ${page.url.href}: ${page.html}`);
    const body = new FormData();
    for (const [name, value] of form.values) if (!(name in typed)) body.append(name, value);
    for (const [name, value] of Object.entries(typed)) body.append(name, value);
    return this.open(action, { method: "POST", body });
  }
}
