type Send = (path: string, init: RequestInit) => Promise<Response>;

interface Trouble {
  readonly call: string;
  readonly meet: (send: () => Promise<Response>) => Promise<Response>;
}

/** What a browser says when the connection ends, whether or not the request arrived. */
const noConnection = () => new TypeError("Failed to fetch");

/**
 * A connection to a real Runtime that fails where a test says. Give `send` to `createStaffClient`, and
 * name the call whose next request should meet the trouble. All others go through.
 */
export function unreliable(send: Send) {
  const troubles: Trouble[] = [];
  const next = (trouble: Trouble) => void troubles.push(trouble);
  return {
    send: (async (path, init) => {
      const { body } = init;
      const at = troubles.findIndex(
        ({ call }) => typeof body === "string" && body.includes(`"call":"${call}"`),
      );
      const [trouble] = at === -1 ? [] : troubles.splice(at, 1);
      const pass = () => send(path, init);
      return trouble ? trouble.meet(pass) : pass();
    }) satisfies Send,
    /** The request never arrives. */
    dropRequest: (call: string) =>
      next({
        call,
        meet: async () => {
          throw noConnection();
        },
      }),
    /** The Runtime does it and answers, and nobody hears the answer. */
    loseReply: (call: string) =>
      next({
        call,
        meet: async (pass) => {
          await pass();
          throw noConnection();
        },
      }),
    /**
     * The client gives up waiting while the request is still on its way. Gives a function that lets it
     * arrive at the Runtime, and answers with what nobody hears.
     */
    delayRequest(call: string) {
      const sent = Promise.withResolvers<() => Promise<Response>>();
      next({
        call,
        meet: async (pass) => {
          sent.resolve(pass);
          throw noConnection();
        },
      });
      return async () => (await sent.promise)();
    },
    /** Gives a function that lets the answer go on, once the Runtime has written it. */
    holdReply(call: string) {
      const answered = Promise.withResolvers<() => void>();
      next({
        call,
        meet: async (pass) => {
          const response = await pass();
          const gate = Promise.withResolvers<void>();
          answered.resolve(gate.resolve);
          await gate.promise;
          return response;
        },
      });
      return answered.promise;
    },
  };
}
