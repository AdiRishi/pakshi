import { isAtDomain } from "@repo/definition";
import { isEmailAddress } from "@repo/definition/values";
import { expect, it } from "vitest";

it("accepts an internationalized domain in ASCII but rejects unsupported local characters", () => {
  expect(isEmailAddress("tom&asha@home.xn--p1ai")).toBe(true);
  expect(isEmailAddress("josé@home.example")).toBe(false);
  expect(isEmailAddress("aſha@home.example")).toBe(false);
});

it("matches the whole school domain, excluding subdomains and similar names", () => {
  const school = { domains: ["school.example"] };
  expect(isAtDomain(school, "ann@school.example")).toBe(true);
  expect(isAtDomain(school, "eve@old.school.example")).toBe(false);
  expect(isAtDomain(school, "eve@school.example.net")).toBe(false);
  expect(isAtDomain(school, "eve@myschool.example")).toBe(false);
});
