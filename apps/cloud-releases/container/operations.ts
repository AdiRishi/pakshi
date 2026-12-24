import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";
import { json } from "node:stream/consumers";
import { pipeline } from "node:stream/promises";

import { bookmarkHeader, domainChangeSchema } from "@repo/cloud-contract";
import type { projectOperations } from "@repo/cloud-host";
import { z } from "zod";

import { InvalidRequest } from "./protocol.ts";

export type Operations = ReturnType<typeof projectOperations>;

export async function read<S extends z.ZodType>(request: IncomingMessage, schema: S) {
  const input = schema.safeParse(await json(request).catch(() => null));
  if (!input.success) throw new InvalidRequest("Update @pakshi/cli. This request is not valid.");
  return input.data;
}

/** Finds what answers with lines, because it can take a while. */
export function findCommand(request: IncomingMessage, operations: Operations) {
  const { pathname, searchParams } = new URL(request.url ?? "/", "http://container");
  switch (`${request.method} ${pathname}`) {
    case "GET /inspection":
      return () => operations.inspect(searchParams.get("reference") ?? undefined);
    case "GET /domains":
      return () => operations.addresses();
    case "POST /domains":
      return async () => {
        const { action, hostname } = await read(request, domainChangeSchema);
        return operations[action](hostname);
      };
  }
}

const tablesSchema = z.array(z.string());

/** Answers with a part of a backup. The CLI asks for each part, so one that fails can be repeated. */
export async function sendBackup(
  request: IncomingMessage,
  response: ServerResponse,
  operations: Operations,
) {
  const { pathname, searchParams } = new URL(request.url ?? "/", "http://container");
  const source = await operations.source();
  const answer = (value: z.infer<ReturnType<typeof z.json>>) => {
    response.setHeader("Content-Type", "application/json");
    response.end(JSON.stringify(value));
  };
  const stream = async (body: ReadableStream<Uint8Array>) => {
    response.setHeader("Content-Type", "application/octet-stream");
    await pipeline(Readable.fromWeb(body), response);
  };
  switch (`${request.method} ${pathname}`) {
    case "GET /backup/tables":
      return answer(await source.moduleTables());
    case "POST /backup/database": {
      const { bookmark, sql } = await source.exportDatabase(await read(request, tablesSchema));
      response.setHeader(bookmarkHeader, bookmark);
      return stream(sql);
    }
    case "GET /backup/mode":
      return answer(await operations.mode());
    case "GET /backup/files":
      return answer([...(await source.listFiles(searchParams.get("prefix") ?? ""))]);
    case "GET /backup/file": {
      const body = await source.readFile(searchParams.get("key") ?? "");
      if (body) return stream(body);
    }
  }
  response.writeHead(404).end();
}
