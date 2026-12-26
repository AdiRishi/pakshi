// What Pakshi's plugin writes for a site. Here it names the one that `<Form>` belongs to.
import type { site } from "../sites/clinic/src/site";

declare module "pakshi" {
  interface Register {
    site: typeof site;
  }
}
