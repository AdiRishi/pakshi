/** What a deployment would do. `release` is the one that is live. */
export const describeSteps = (
  name: string,
  steps: readonly string[],
  release: number | null | undefined,
) =>
  steps.length
    ? `A deployment of ${name} would:\n${steps.map((step) => `- ${step}`).join("\n")}`
    : `Release ${release} of ${name} is live, and a deployment would change nothing.`;

interface Deployed {
  readonly name: string;
  readonly release: number;
  readonly address: string;
  readonly changed: boolean;
  readonly seconds: number;
}

/** How a deployment went. */
export const describeDeployed = ({ name, release, address, changed, seconds }: Deployed) =>
  changed
    ? `Release ${release} is live at ${address} after ${seconds.toFixed(1)} seconds.`
    : `Nothing has changed. Release ${release} of ${name} is live at ${address}.`;
