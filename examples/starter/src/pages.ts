import { createServerFn } from "@tanstack/react-start";

import { site } from "./site";

export const openHome = createServerFn().handler(() => site.data.home.get());
