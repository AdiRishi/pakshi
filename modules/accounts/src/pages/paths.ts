export const signInPath = "/pakshi/sign-in";
export const codePath = `${signInPath}/code` as const;
export const detailsPath = `${signInPath}/details` as const;

const withReturn = (path: string, returnTo: string) =>
  `${path}?${new URLSearchParams({ returnTo }).toString()}`;
/** The sign-in page, for somebody who comes back to `returnTo`. */
export const signInAddress = (returnTo: string) => withReturn(signInPath, returnTo);
export const detailsAddress = (returnTo: string) => withReturn(detailsPath, returnTo);
