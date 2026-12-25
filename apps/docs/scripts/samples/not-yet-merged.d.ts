// Names of the approved SDK that the branch for the shop brings. Delete this file, and
// the line in write-project.ts that copies it, when they are in.
import type { ReactNode } from "react";

declare module "pakshi/react" {
  function Checkout(): ReactNode;
}
