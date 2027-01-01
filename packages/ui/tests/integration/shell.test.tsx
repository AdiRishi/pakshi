import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { Shell } from "@repo/ui";
import { configure, getConfig, screen } from "@testing-library/react";
import type { ComponentProps } from "react";
import { expect, test } from "vitest";

import { press, settle, show } from "./show.tsx";

/** The link of an app's router, which gets its text from the menu. */
const PlainPage = ({
  to,
  isOpen = false,
  children,
  ...props
}: ComponentProps<"a"> & { to: string; isOpen?: boolean }) => (
  <a href={to} aria-current={isOpen ? "page" : undefined} {...props}>
    {children}
  </a>
);

/** The menu of a school, for somebody who has one of its pages open. */
function openAt(path: "/orders" | "/guides") {
  const page = (label: string, to: string) => ({
    label,
    isHere: to === path,
    link: <PlainPage to={to} isOpen={to === path} />,
  });
  show(
    <Shell
      brand="School"
      home={<PlainPage to="/" />}
      menu={[
        {
          places: [
            page("Orders", "/orders"),
            {
              label: "Website",
              useCount: () => 3,
              places: [page("News", "/news"), page("Guides", "/guides")],
            },
          ],
        },
      ]}
    >
      The page
    </Shell>,
  );
  return settle();
}

test("somebody looks into a group of the menu without leaving their page", async ({
  onTestFinished,
}) => {
  const config = getConfig();
  onTestFinished(() => configure(config));
  configure({ computedStyleSupportsPseudoElements: true });
  const styles = await readFile(join(import.meta.dirname, "../../src/parts.css"), "utf8");
  show(<style>{styles}</style>);
  await openAt("/orders");
  expect(screen.queryByRole("link", { name: "News" })).toBeNull();
  await press(/^Website\s*3$/u);
  expect(screen.getByRole("link", { name: "News" })).toBeTruthy();
  expect(screen.getByRole("link", { current: "page" }).textContent).toBe("Orders");
});

test("a direct link to a page in a group shows where it is in the menu", async () => {
  await openAt("/guides");
  expect(screen.getByRole("link", { current: "page" }).textContent).toBe("Guides");
  expect(screen.getByRole("button", { name: /^Menu.*Guides$/u })).toBeTruthy();
});
