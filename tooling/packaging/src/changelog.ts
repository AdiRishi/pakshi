import github from "@changesets/changelog-github";

// The published packages share one version, so a list of updated dependencies tells a reader nothing.
const changelog: typeof github = { ...github, getDependencyReleaseLine: () => "" };

export default changelog;
