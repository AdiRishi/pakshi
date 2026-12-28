import { returnAddress } from "@repo/pages";
import { expect, it } from "vitest";

it.each([
  "https://evil.example/courses",
  "//evil.example",
  "/\\evil.example",
  "/..//evil.example",
  "javascript:alert(1)",
  "https://school.example@evil.example/",
  "blob:https://school.example/courses",
])("keeps the sign-in destination on the original site for %s", (returnTo) => {
  const url = new URL("https://school.example/welcome");
  expect(returnAddress({ url }, returnTo)).toMatchObject({
    origin: "https://school.example",
    protocol: "https:",
  });
});
