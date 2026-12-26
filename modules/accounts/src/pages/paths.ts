import { signInPage } from "@repo/definition/wire";

export const accountPath = "/pakshi/account";
export const newAddressPath = `${accountPath}/email` as const;
/** For the hooks of `pakshi/react`. */
export const passkeyPath = `${signInPage}/passkey` as const;
export const newPasskeyPath = `${accountPath}/passkey` as const;
export const signOutPath = "/pakshi/sign-out";
export const codePath = `${signInPage}/code` as const;
export const detailsPath = `${signInPage}/details` as const;

const withReturn = (path: string, returnTo: string) =>
  `${path}?${new URLSearchParams({ returnTo }).toString()}`;
/** The sign-in page, for somebody who comes back to `returnTo`. */
export const signInAddress = (returnTo: string) => withReturn(signInPage, returnTo);
export const detailsAddress = (returnTo: string) => withReturn(detailsPath, returnTo);
