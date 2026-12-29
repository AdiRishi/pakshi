import { Auth, signedInLayer } from "@repo/accounts/runtime";
import { pretendEmail } from "@repo/email/pretend";
import { filesLayer } from "@repo/files/runtime";
import { Bucket, CodesADay, Settings, type SiteStorage } from "@repo/module/runtime";
import { env } from "cloudflare:workers";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

declare global {
  namespace Cloudflare {
    interface Env {
      FILES: R2Bucket;
    }
  }
}

export const secret = Redacted.make("test site");
export const people = (storage: SiteStorage, settings: Record<string, string>) =>
  signedInLayer.pipe(
    Layer.provideMerge(
      Layer.mergeAll(
        Auth.layer({ storage, secret }),
        Layer.succeed(CodesADay, { most: null }),
        Settings.layer(settings),
        filesLayer({ bucket: env.FILES, secret }),
        pretendEmail(() => undefined),
        Layer.succeed(Bucket, env.FILES),
      ),
    ),
  );
