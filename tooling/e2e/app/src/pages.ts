import { query } from "pakshi";

import { site } from "./site";

export const openHome = query({
  run: async () => {
    const [{ heading }, letters] = await Promise.all([
      site.data.home.get(),
      site.system.data.letters.all(),
    ]);
    return { heading, letters: letters.map(({ text }) => text) };
  },
});
