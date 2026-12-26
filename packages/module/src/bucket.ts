import type { R2Bucket } from "@cloudflare/workers-types";
import * as Context from "effect/Context";

/**
 * The site's bucket, for what a module makes itself. Each module has a folder with its name. What
 * people upload is in `Files`.
 */
export class Bucket extends Context.Service<Bucket, R2Bucket>()("@repo/module/Bucket") {}
