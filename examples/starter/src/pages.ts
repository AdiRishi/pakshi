import { query } from "pakshi";

import { site } from "./site";

export const openHome = query(() => site.data.home.get());
