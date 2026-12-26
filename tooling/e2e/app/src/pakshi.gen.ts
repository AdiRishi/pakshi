// Pakshi writes this file from src/site.ts, src/handlers and src/texts. Don't edit it, and commit it.
import { joinApp } from "pakshi/app";

import "./handlers/letters";
import { site } from "./site";

export const { withPakshi, Workflows } = joinApp({
  site,
  address: "https://www.tidewater.example",
});

declare module "pakshi" {
  interface Register {
    site: typeof site;
  }
}
