import type { Installation } from "@repo/cloud-contract/installation";

export const installation: Installation = {
  prefix: "try",
  edge: "try-edge",
  sites: "sites",
  runtimes: "runtimes",
  siteCandidates: "site-candidates",
  previews: "previews",
  directory: "d".repeat(32),
  traffic: "observe",
  builds: "try-builds",
  sitesDomain: "sites.example",
  domainsZone: "zone-id",
};
