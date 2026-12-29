import type { StaffClient } from "pakshi/staff";
import type { TestSite } from "pakshi/testing";

import type { site } from "./reference-site.ts";

type Staff = Parameters<Parameters<typeof site.action>[2]["run"]>[0]["staff"];
export type Permission = Parameters<Staff["can"]>[0];

declare const staff: StaffClient;
export type Calls = {
  [Name in Parameters<StaffClient["call"]>[0]]: Parameters<typeof staff.call<Name>>[1];
};
export type SignIn = {
  [Name in Parameters<StaffClient["signIn"]>[0]]: Parameters<typeof staff.signIn<Name>>[1];
};

export type { StaffClient };
export type Local = TestSite<typeof site>;
