interface PassedOn {
  readonly to: string;
  readonly domains: readonly string[];
  readonly headers?: { readonly [name: string]: string };
}

/**
 * Sends what this program asks at these domains to another address, with the real one in a header.
 * So nothing in the program itself knows of a test.
 */
export function passOn({ to, domains, headers = {} }: PassedOn) {
  const real = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const request = new Request(input, init);
    const { hostname } = new URL(request.url);
    if (!domains.some((domain) => `.${hostname}`.endsWith(`.${domain}`))) return real(request);
    const { method } = request;
    return real(to, {
      method,
      headers: {
        ...Object.fromEntries(request.headers),
        ...headers,
        "Pakshi-Try-Url": request.url,
      },
      ...(method !== "GET" && method !== "HEAD" && { body: await request.arrayBuffer() }),
      redirect: "manual",
    });
  };
}

/** The same as code, to put in front of a program that is built or runs by itself. */
export const passOnCode = (options: PassedOn) =>
  `(${passOn.toString()})(${JSON.stringify(options)});\n`;
