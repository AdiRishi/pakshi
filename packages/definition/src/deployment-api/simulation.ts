import * as HttpApi from "effect/http-api/HttpApi";
import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Schema from "effect/Schema";

import { OutgoingEmailSchema } from "../schema.ts";
import { strictly } from "../strictly.ts";
import { OnlyDeployer } from "./access.ts";
import { simulationPath, studioPath } from "./paths.ts";

const Moment = Schema.Struct({ to: Schema.Int });
/** When something falls due next, in milliseconds since 1970. Nothing may ever do. */
const NextDue = Schema.Struct({ at: Schema.NullOr(Schema.Int) });

const simulation = HttpApiGroup.make("simulation")
  .add(
    /** What the site has sent, the oldest first, after the first `skip` ones. */
    HttpApiEndpoint.get("emails", "/emails", {
      query: { skip: Schema.FiniteFromString },
      success: Schema.Array(OutgoingEmailSchema),
    }),
    /** Signs in to the site's own account, and answers with the value of the session's cookie. */
    HttpApiEndpoint.post("signIn", "/sign-in", {
      payload: Schema.Struct({ account: Schema.String }),
      success: Schema.String,
    }),
    /** Does what a buyer does on the payment page, and says where they come back to. */
    HttpApiEndpoint.post("pay", "/pay", {
      payload: Schema.Struct({
        url: Schema.String,
        outcome: Schema.Literals(["paid", "declined", "cancelled"]),
      }),
      success: Schema.Struct({ returnedTo: Schema.String }),
    }),
    /** Gives all of a payment back. */
    HttpApiEndpoint.post("refund", "/refund", {
      payload: Schema.Struct({ payment: Schema.String }),
    }),
    /** The simulated bank refuses renewals from now on. */
    HttpApiEndpoint.post("declineRenewals", "/decline-renewals"),
    HttpApiEndpoint.get("next", "/next", { success: NextDue }),
    /** Runs the jobs that are due. */
    HttpApiEndpoint.post("settle", "/settle"),
    /** Runs one of the site's own jobs now, and says why it failed. `null` if it didn't. */
    HttpApiEndpoint.post("runJob", "/run-job", {
      payload: Schema.Struct({ name: Schema.String }),
      success: Schema.Struct({ failed: Schema.NullOr(Schema.String) }),
    }),
    /** Sets the clock, and runs nothing. */
    HttpApiEndpoint.post("start", "/start", { payload: Moment }),
    /** Moves the clock there in one step and runs what is due then. */
    HttpApiEndpoint.post("step", "/step", { payload: Moment, success: NextDue }),
    /** Moves the clock, and runs what falls due on the way. */
    HttpApiEndpoint.post("advance", "/advance", { payload: Moment }),
  )
  .prefix(simulationPath)
  .middleware(OnlyDeployer);

/** Opens Studio as an owner, without a password. It works on the developer's computer only. */
const developer = HttpApiGroup.make("developer").add(HttpApiEndpoint.get("openStudio", studioPath));

/** For `pakshi/testing` and local development. A deployed site doesn't have it. */
export const SimulationApi = HttpApi.make("simulation")
  .add(simulation, developer)
  .annotate(HttpApi.PayloadParseOptions, strictly);
