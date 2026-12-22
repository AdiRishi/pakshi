import { once } from "node:events"
import assert from "node:assert/strict"
import { spawn } from "node:child_process"
import { join, resolve } from "node:path"
import { pathToFileURL } from "node:url"
import { createMessageConnection } from "vscode-jsonrpc/node.js"

export async function editor(t, site, route, others = []) {
  const uri = (path) => pathToFileURL(join(site.root, path)).href
  const child = spawn(resolve("node_modules/.bin/tsc"), ["--lsp", "--stdio"], {
    cwd: site.root,
    stdio: ["pipe", "pipe", "inherit"],
  })
  const rpc = createMessageConnection(child.stdout, child.stdin)
  t.after(async () => {
    await rpc.sendRequest("shutdown")
    const exited = once(child, "exit")
    child.stdin.end()
    rpc.dispose()
    const [status] = await exited
    assert.equal(status, 0)
  })
  rpc.listen()
  await rpc.sendRequest("initialize", {
    processId: process.pid,
    rootUri: uri(""),
    workspaceFolders: [{ name: "abhyas", uri: uri("") }],
    capabilities: {
      textDocument: {
        completion: { completionItem: { snippetSupport: false } },
        diagnostic: {},
      },
    },
  })
  await rpc.sendNotification("initialized", {})
  const versions = new Map()
  for (const path of [...others, route]) {
    versions.set(path, 1)
    await rpc.sendNotification("textDocument/didOpen", {
      textDocument: {
        uri: uri(path),
        languageId: "typescript",
        version: 1,
        text: await site.read(path),
      },
    })
  }
  async function completions(after) {
    const prefix = after.split("\n")
    const pos = { line: prefix.length - 1, character: prefix.at(-1).length }
    const suggestions = await rpc.sendRequest("textDocument/completion", {
      textDocument: { uri: uri(route) },
      position: pos,
      context: { triggerKind: 1 },
    })
    return suggestions.items ?? suggestions
  }
  return {
    async fields(after) {
      return (await completions(after)).map((s) => s.label).sort()
    },
    async suggestion(after, label) {
      const item = (await completions(after)).find((s) => s.label === label)
      return rpc.sendRequest("completionItem/resolve", item)
    },
    async edit(path, text) {
      const version = versions.get(path) + 1
      versions.set(path, version)
      await rpc.sendNotification("textDocument/didChange", {
        textDocument: { uri: uri(path), version },
        contentChanges: [{ text }],
      })
    },
    async diagnostics() {
      const report = await rpc.sendRequest("textDocument/diagnostic", {
        textDocument: { uri: uri(route) },
      })
      return report.items
    },
  }
}
