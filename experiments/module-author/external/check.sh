#!/usr/bin/env bash
set -euo pipefail

cd "$(dirname "$0")/.."
lab="$PWD"
export pnpm_config_store_dir
pnpm_config_store_dir=$(pnpm store path)
scratch=$(mktemp -d)
trap 'rm -rf "$scratch"' EXIT
mkdir "$scratch"/{access,library,host}

compile_package() {
  "$lab/node_modules/.bin/tsc" --ignoreConfig --module NodeNext --target ES2023 \
    --strict --skipLibCheck --declaration --outDir dist "$1"
  pnpm pack --pack-destination "$scratch"
}

cp access/services.ts "$scratch/access/"
cp external/library/* "$scratch/library/"
cp -R access subscriptions payments identity.ts fixtures.ts generate.ts tsconfig.json package.json pnpm-lock.yaml "$scratch/host/"
cp external/{school.test,sites}.ts "$scratch/host/"
cd "$scratch/access"
cat > package.json <<'JSON'
{
  "name": "@pakshi-lab/access",
  "type": "module",
  "version": "1.0.0",
  "exports": { "./services": "./dist/services.js" },
  "files": ["dist"],
  "peerDependencies": { "effect": "4.0.0" }
}
JSON
pnpm install --offline
compile_package services.ts
cd "$scratch/library"
pnpm add --offline --save-dev ../pakshi-lab-access-1.0.0.tgz effect@4.0.0
compile_package index.ts

cd "$scratch/host"
pnpm add --offline ../pakshi-lab-access-1.0.0.tgz ../example-course-library-1.0.0.tgz
node generate.ts
pnpm exec tsc
cat generated/school.d.ts
node --test school.test.ts
