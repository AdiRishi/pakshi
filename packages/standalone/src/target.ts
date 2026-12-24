export interface Target {
  accountId: string;
  name: string;
}

export function checkTarget({ accountId, name }: Target) {
  if (!/^[0-9a-f]{32}$/u.test(accountId)) throw new Error("Specify a Cloudflare account ID.");
  // A queue name has at most 63 characters, and the longest one adds ten.
  if (!/^[a-z0-9](?:[a-z0-9-]{0,51}[a-z0-9])?$/u.test(name))
    throw new Error(
      "Specify a Worker name of 1 to 53 lowercase letters, numbers or internal hyphens.",
    );
}

export function runtimeName(name: string) {
  return name + "-runtime";
}

export function buildsBucket(name: string) {
  return name + "-builds";
}
