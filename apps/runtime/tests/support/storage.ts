import type { HostedStorage } from "@repo/module/usage";
import { env } from "cloudflare:workers";
import { onTestFinished } from "vitest";

export function bindStorage(capacity: number) {
  let revision = 0;
  const pending = new Map<string, number>();
  const stored = new Map<string, number>();
  let available = true;
  let ready = false;
  const meter: HostedStorage = {
    async reserve(id, bytes) {
      if (!available) throw new Error("Host offline");
      if (!ready) return "inventory";
      if (pending.has(id)) return "conflict";
      const held = [...pending.values(), ...stored.values()].reduce((sum, value) => sum + value, 0);
      if (held + bytes > capacity) return "full";
      revision++;
      pending.set(id, bytes);
      return "reserved";
    },
    async retain(id, bytes) {
      revision++;
      pending.delete(id);
      stored.set(id, bytes);
    },
    async release(ids) {
      revision++;
      for (const id of ids) {
        pending.delete(id);
        stored.delete(id);
      }
    },
    async revision() {
      return revision;
    },
    async reconcile({ files, through, revision: expected }) {
      if (expected !== revision) return null;
      for (const { id, bytes } of files) stored.set(id, bytes);
      ready = through === null;
      return revision;
    },
    async observe() {},
  };
  Object.assign(env, { HOSTED_STORAGE: meter });
  onTestFinished(() => {
    Reflect.deleteProperty(env, "HOSTED_STORAGE");
  });
  return {
    pending,
    stored,
    meter,
    disconnect: () => {
      available = false;
    },
  };
}
