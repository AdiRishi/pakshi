import assert from "node:assert/strict";

import { getPackages, type Package } from "@manypkg/get-packages";

const { packages } = await getPackages(process.cwd());
const byName = new Map(packages.map((pkg) => [pkg.packageJson.name, pkg]));

function dependencies(pkg: Package) {
  const { dependencies, devDependencies, peerDependencies } = pkg.packageJson;
  return Object.keys({ ...dependencies, ...devDependencies, ...peerDependencies }).flatMap(
    (name) => byName.get(name) ?? [],
  );
}

for (const pkg of packages) {
  const { name, version, private: internal, devDependencies } = pkg.packageJson;
  if (internal) assert.equal(version, undefined, `${name} is private and should be unversioned`);
  else assert.ok(version, `${name} needs a version for npm`);
  for (const dependency of dependencies(pkg)) {
    const path = dependency.relativeDir;
    const target = dependency.packageJson.name;
    // These build and deploy applications, or test them. They never import one.
    if (devDependencies?.[target] && /^(?:tooling\/|infra$)/u.test(pkg.relativeDir)) continue;
    assert.ok(!path.startsWith("apps/"), `${name} imports an application at ${path}`);
    if (!dependency.packageJson.private) continue;
    if (!internal) {
      assert.ok(devDependencies?.[target], `${name} must bundle ${target} at build time`);
    }
    if (pkg.relativeDir.startsWith("examples/")) {
      assert.ok(
        devDependencies?.[target] && path.startsWith("tooling/"),
        `${name} needs a private package at ${path}`,
      );
    }
  }
}

function checkTree(root: string, forbidden: RegExp) {
  const start = byName.get(root);
  assert.ok(start, `Unknown package ${root}`);
  const seen = new Set<Package>();
  function visit(pkg: Package, path: string) {
    assert.ok(!forbidden.test(pkg.relativeDir), `Forbidden dependency: ${path}`);
    if (seen.has(pkg)) return;
    seen.add(pkg);
    for (const child of dependencies(pkg)) {
      visit(child, `${path} -> ${child.packageJson.name}`);
    }
  }
  visit(start, root);
}

for (const name of ["standalone", "runtime-worker", "local-dev", "deploy", "studio"]) {
  checkTree(`@repo/${name}`, /^cloud\//u);
}
// Pakshi Cloud deploys with these, next to the credentials of every project. They must not be able
// to start a site's own code.
for (const name of ["deploy", "cloud-host"]) {
  checkTree(`@repo/${name}`, /^packages\/(site-build|local-dev)$/u);
}
for (const pkg of packages) {
  if (pkg.packageJson.name === "pakshi" || pkg.relativeDir.endsWith("/site")) {
    checkTree(
      pkg.packageJson.name,
      /^(providers\/|modules\/[^/]+\/runtime$|packages\/(runtime|runtime-worker|database)$)/u,
    );
  }
}
