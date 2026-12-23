export class ControlError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

export function controlBase(url: string) {
  const base = new URL(url);
  const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(base.hostname);
  if (base.protocol !== "https:" && !(base.protocol === "http:" && loopback)) {
    throw new Error("Use HTTPS for the control API.");
  }
  return base;
}

export function cloudOrigin(value: string) {
  const url = controlBase(value);
  if (url.username || url.password || url.pathname !== "/" || url.search || url.hash)
    throw new Error("Use a Cloud origin without credentials, a path, a query or a fragment.");
  return url.origin;
}
