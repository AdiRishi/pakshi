import type { StillOpen } from "./list";

/** Each thing that a removal still has to do, as a line. */
export const describeOpen = ({ account, deployments, previews, studios }: StillOpen) => [
  ...(account ? ["Their account and their computers"] : []),
  ...(deployments ? ["A deployment that they began"] : []),
  ...previews.map((name) => `The preview of ${name}`),
  ...studios.map(({ name, isAskedLater }) =>
    isAskedLater
      ? `The Studio of ${name}, which is asked once the website is back`
      : `The Studio of ${name}, which didn’t answer yet`,
  ),
];
