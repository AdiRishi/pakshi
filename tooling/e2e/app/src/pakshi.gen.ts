/* eslint-disable */
// biome-ignore-all lint: Pakshi writes this file.
// biome-ignore-all format: Pakshi writes this file.
// Pakshi writes this file from src/site.ts, src/handlers and src/texts. Don't edit it, and commit it. A
// formatter should leave it out, because Pakshi would write it back.
import { joinApp } from "pakshi/app";

import "./handlers/letters";
import { site } from "./site";

export const { withPakshi, Workflows } = joinApp({
  site,
  address: "https://www.tidewater.example",
  serverFunctions: process.env.TSS_SERVER_FN_BASE,
});

declare module "pakshi" {
  interface Register {
    site: typeof site;
  }
}
