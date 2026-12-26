import { createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import * as Schema from "effect/Schema";

const Whose = Schema.toStandardSchemaV1(Schema.Struct({ userId: Schema.String }));

/** For somebody of whom we know in another way who they are. No address leads here. */
export const openSession = createAuthEndpoint.serverOnly(
  { method: "POST", body: Whose },
  async (ctx) => {
    const { internalAdapter } = ctx.context;
    const user = await internalAdapter.findUserById(ctx.body.userId);
    if (!user) throw new Error("There is nobody with this ID.");
    const session = await internalAdapter.createSession(user.id);
    await setSessionCookie(ctx, { session, user });
    return { token: session.token };
  },
);
