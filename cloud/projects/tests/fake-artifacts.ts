import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buffer } from "node:stream/consumers";
import { gunzipSync } from "node:zlib";

import * as Schema from "effect/Schema";

const NewRepository = Schema.Struct({ name: Schema.String });
const NewToken = Schema.Struct({ repo: Schema.String, scope: Schema.Literals(["read", "write"]) });

const answer = (result: Schema.Json) => Response.json({ success: true, errors: [], result });
const refuse = (status: number, code: number, message: string) =>
  Response.json({ success: false, errors: [{ code, message }], result: null }, { status });

/** Cloudflare Artifacts, with the `git` of this computer behind it. */
export function fakeArtifacts() {
  const names = new Set<string>();
  const tokens = new Map<string, typeof NewToken.Type>();
  /** Most tests never run `git`, so there is no folder before it asks for the first time. */
  let folder: string | null = null;
  const pathOf = (name: string) => join(folder ?? "", `${name}.git`);
  const isOnDisk = (name: string) => folder !== null && existsSync(pathOf(name));

  const gitIn = (name: string, ...args: readonly string[]) =>
    execFileSync("git", ["-C", pathOf(name), ...args], { encoding: "utf8" });

  async function api(request: Request, path: string) {
    const { method } = request;
    if (path === "tokens") {
      const token = await Schema.decodeUnknownPromise(NewToken)(await request.json());
      if (!names.has(token.repo)) return refuse(404, 10200, "Repo not found");
      const plaintext = `art_v2_x_${tokens.size}`;
      tokens.set(plaintext, token);
      return answer({ plaintext });
    }
    if (path === "repos" && method === "GET")
      return answer(Array.from(names, (name) => ({ name })));
    if (path === "repos") {
      const { name } = await Schema.decodeUnknownPromise(NewRepository)(await request.json());
      if (names.has(name)) return refuse(409, 10201, `repo already exists: ${name}`);
      names.add(name);
      return answer({ name });
    }
    const [, name = "", part, hash = ""] = path.split("/");
    if (!names.has(name)) return refuse(404, 10200, "Repo not found");
    if (method === "DELETE") {
      names.delete(name);
      if (isOnDisk(name)) rmSync(pathOf(name), { recursive: true });
      return answer(null);
    }
    if (part === "file") {
      const query = new URL(request.url).searchParams;
      const file = `${query.get("ref")}:${query.get("path")}`;
      return new Response(gitIn(name, "show", file));
    }
    if (part === "commit") {
      const format = "--format=%T%n%P%n%ct%n%B";
      const [treeHash = "", parents = "", seconds, ...message] = gitIn(
        name,
        "show",
        "-s",
        format,
        hash,
      )
        .trimEnd()
        .split("\n");
      return answer({
        hash,
        treeHash,
        parents: parents.split(" ").filter(Boolean),
        committedAt: Number(seconds),
        message: message.join("\n"),
      });
    }
    if (part === "tree") {
      const ref = new URL(request.url).searchParams.get("ref") ?? "HEAD";
      const lines = gitIn(name, "ls-tree", "-r", ref).trimEnd().split("\n").filter(Boolean);
      const entries = lines.map((line) => {
        const [about = "", path = ""] = line.split("\t");
        const [, type = "", hash = ""] = about.split(" ");
        return { path, hash, type };
      });
      return answer({ truncated: false, entries });
    }
    if (part !== "refs") return refuse(404, 10200, "Not found");
    if (!isOnDisk(name)) return answer({ refs: [] });
    const lines = gitIn(name, "for-each-ref", "--format=%(refname) %(objectname)");
    const refs = lines.split("\n").flatMap((line) => {
      const [name = "", hash = ""] = line.split(" ");
      return name ? [{ name, hash }] : [];
    });
    return answer({ refs });
  }

  async function git(request: Request, { pathname, searchParams }: URL) {
    const [, name = "", part = ""] = /\/([^/]+)\.git\/(.+)$/u.exec(pathname) ?? [];
    const service = searchParams.get("service") ?? part;
    const token = tokens.get(request.headers.get("Authorization")?.slice("Bearer ".length) ?? "");
    // One that can write can also read.
    if (token?.repo !== name || (service === "git-receive-pack" && token.scope === "read"))
      return new Response("Insufficient permissions", { status: 403 });
    folder ??= mkdtempSync(join(tmpdir(), "pakshi-artifacts-"));
    if (!isOnDisk(name)) execFileSync("git", ["init", "--bare", "-q", "-b", "main", pathOf(name)]);
    const isFirst = request.method === "GET";
    const child = spawn(
      "git",
      [
        "-c",
        "uploadpack.allowAnySHA1InWant=true",
        service.slice("git-".length),
        "--stateless-rpc",
        ...(isFirst ? ["--advertise-refs"] : []),
        pathOf(name),
      ],
      {
        env: { PATH: process.env["PATH"], GIT_PROTOCOL: request.headers.get("Git-Protocol") ?? "" },
        stdio: ["pipe", "pipe", "ignore"],
      },
    );
    const body = Buffer.from(await request.arrayBuffer());
    // It answers the first request without reading anything, and may be gone by now.
    child.stdin.on("error", () => {});
    child.stdin.end(request.headers.get("Content-Encoding") === "gzip" ? gunzipSync(body) : body);
    const said = await buffer(child.stdout);
    const line = `# service=${service}\n`;
    const start = `${(line.length + 4).toString(16).padStart(4, "0")}${line}0000`;
    return new Response(isFirst ? Buffer.concat([Buffer.from(start), said]) : said, {
      headers: {
        "Content-Type": `application/x-${service}-${isFirst ? "advertisement" : "result"}`,
      },
    });
  }

  return {
    api,
    git,
    names,
    stop: () => {
      if (folder !== null) rmSync(folder, { recursive: true });
    },
  };
}
