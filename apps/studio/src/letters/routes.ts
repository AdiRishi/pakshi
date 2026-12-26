import { createRoute } from "@tanstack/react-router";
import { MailOpen, PenLine } from "lucide-react";
import * as z from "zod/mini";

import type { PageContext } from "../shell/menu.tsx";
import { lazyPage } from "../shell/part.ts";
import { shellRoute } from "../shell/route.ts";

/** Who writes letters. It becomes `letters.edit`, and sending `letters.send`. */
const isHere = ({ can }: PageContext) => can("people.edit");

const root = createRoute({
  getParentRoute: () => shellRoute,
  path: "/letters",
  staticData: {
    isHere,
    menu: ({ names }) => [
      { part: "people", label: names.letters, icon: MailOpen, link: { to: "/letters" } },
    ],
    beginnings: ({ names }) => [
      {
        id: "letter",
        label: names.letter,
        icon: PenLine,
        link: () => ({
          to: "/letters/$id",
          params: { id: crypto.randomUUID() },
          search: { new: true },
        }),
      },
    ],
  },
});

const list = createRoute({
  getParentRoute: () => root,
  path: "/",
  component: lazyPage(() => import("./list-page.tsx"), "LettersPage"),
});

const one = createRoute({
  getParentRoute: () => root,
  path: "$id",
  validateSearch: z.object({
    /** Nobody has written anything in it yet. */
    new: z.catch(z.optional(z.literal(true)), undefined),
    language: z.catch(z.optional(z.string()), undefined),
  }),
  component: lazyPage(() => import("./letter-page.tsx"), "LetterPage"),
});

export const lettersRoute = root.addChildren([list, one]);
