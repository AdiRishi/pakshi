// Pakshi writes this file, so that `action` and `<Form>` know your site. Don't edit it.
import type { site } from "./site";

declare module "pakshi" {
  interface Register {
    site: typeof site;
  }
}
