import * as Cloudflare from "@alchemy.run/cloudflare";
import * as Alchemy from "alchemy";

import { cloud } from "./src/cloud.ts";
import { stackName, state } from "./src/state.ts";

export default Alchemy.Stack(stackName, { providers: Cloudflare.providers(), state }, cloud);
