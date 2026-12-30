import * as HttpApiEndpoint from "effect/http-api/HttpApiEndpoint";
import * as HttpApiGroup from "effect/http-api/HttpApiGroup";
import * as Schema from "effect/Schema";

import { OnProject, params, projectPath, WithLogin } from "./access.ts";
import { NotNow, Refused } from "./errors.ts";
import { NeedsRole } from "./roles.ts";

/** The site's own code reads the names in its definition's `secrets`, and Pakshi's Runtime all others. */
const SecretReader = Schema.Literals(["site", "runtime"]);

const secretParams = { ...params, name: Schema.String };

export const secrets = HttpApiGroup.make("secrets")
  .add(
    HttpApiEndpoint.get("list", "/secrets", {
      params,
      success: Schema.Struct({
        site: Schema.Array(Schema.String),
        runtime: Schema.Array(Schema.String),
      }),
      error: [Refused, NotNow],
    }).annotate(NeedsRole, "developer"),
    /** Nobody can read the value again. */
    HttpApiEndpoint.put("set", "/secrets/:name", {
      params: secretParams,
      payload: Schema.Struct({ value: Schema.String, reader: SecretReader }),
      /** What a deployment that was refused still needs. With the last one, it goes on. */
      success: Schema.Struct({ missing: Schema.Array(Schema.String) }),
      error: [Refused, NotNow],
    }).annotate(NeedsRole, "developer"),
    HttpApiEndpoint.delete("delete", "/secrets/:name", {
      params: secretParams,
      error: [Refused, NotNow],
    }).annotate(NeedsRole, "developer"),
    /** Gives the site another key for what it signs itself. Everybody has to sign in again. */
    HttpApiEndpoint.post("renewKey", "/key", {
      params,
      error: [Refused, NotNow],
    }).annotate(NeedsRole, "lead"),
  )
  .prefix(projectPath)
  .middleware(OnProject)
  .middleware(WithLogin);

const DnsRecord = Schema.Struct({
  type: Schema.String,
  name: Schema.String,
  value: Schema.String,
});

export const ProjectDomain = Schema.Struct({
  hostname: Schema.String,
  /** Emails and payments lead there. */
  main: Schema.Boolean,
  /**
   * - `unproven`: the TXT record isn't there yet.
   * - `waiting`: the CNAME isn't there yet, or Cloudflare still makes the certificate.
   * - `ready`: visitors reach the site.
   */
  state: Schema.Literals(["unproven", "waiting", "ready"]),
  /** Cloudflare's own words. */
  problem: Schema.NullOr(Schema.String),
  /** What its owner sets in their DNS. */
  records: Schema.Array(DnsRecord),
});
export type ProjectDomain = typeof ProjectDomain.Type;

const domainParams = { ...params, hostname: Schema.String };

export const domains = HttpApiGroup.make("domains")
  .add(
    HttpApiEndpoint.get("list", "/domains", {
      params,
      success: Schema.Struct({
        /** The one that every project has. */
        address: Schema.String,
        main: Schema.String,
        domains: Schema.Array(ProjectDomain),
      }),
      error: Refused,
    }).annotate(NeedsRole, "developer"),
    /** Brings a domain one step further. The first one that is ready becomes the main one. */
    HttpApiEndpoint.put("connect", "/domains/:hostname", {
      params: domainParams,
      payload: Schema.Struct({ main: Schema.Boolean }),
      success: ProjectDomain,
      error: [Refused, NotNow],
    }).annotate(NeedsRole, "lead"),
    HttpApiEndpoint.delete("remove", "/domains/:hostname", {
      params: domainParams,
      /** The main address from now on. */
      success: Schema.Struct({ main: Schema.String }),
      error: [Refused, NotNow],
    }).annotate(NeedsRole, "lead"),
  )
  .prefix(projectPath)
  .middleware(OnProject)
  .middleware(WithLogin);

export const transfer = HttpApiGroup.make("transfer")
  .add(
    /**
     * Moves the project to another organization, or asks its leads if this person doesn't lead it. It replaces
     * an earlier question.
     */
    HttpApiEndpoint.put("start", "/organization", {
      params,
      payload: Schema.Struct({ organization: Schema.String }),
      success: Schema.Struct({
        organization: Schema.String,
        /** `false` until a lead of the other organization accepts it. */
        hasMoved: Schema.Boolean,
        /** Where they do that. */
        url: Schema.String,
      }),
      error: Refused,
    }).annotate(NeedsRole, "lead"),
    HttpApiEndpoint.delete("cancel", "/organization", { params }).annotate(NeedsRole, "lead"),
  )
  .prefix(projectPath)
  .middleware(OnProject)
  .middleware(WithLogin);

export const deletion = HttpApiGroup.make("deletion")
  .add(
    /** Takes the project offline now. Its data goes at `dataGoesAt`, unless a lead brings it back. */
    HttpApiEndpoint.delete("start", "/", {
      params,
      success: Schema.Struct({ dataGoesAt: Schema.Date }),
      error: Refused,
    }).annotate(NeedsRole, "lead"),
  )
  .prefix(projectPath)
  .middleware(OnProject)
  .middleware(WithLogin);
