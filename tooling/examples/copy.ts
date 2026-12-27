import { cp, lstat, mkdir, readdir, symlink } from "node:fs/promises";
import { basename, join } from "node:path";

export async function copySource(source: string, destination: string) {
  await cp(source, destination, {
    recursive: true,
    async filter(path) {
      const name = basename(path);
      if (name.startsWith(".") || ["node_modules", "dist", "pakshi.json"].includes(name))
        return false;
      return !(await lstat(path)).isSymbolicLink();
    },
  });
}

/** Share the installed packages. Vite and Pakshi must have their own cache and data. */
export async function copyExample(source: string, destination: string) {
  await copySource(source, destination);
  const installed = join(source, "node_modules");
  const packages = join(destination, "node_modules");
  await mkdir(packages);
  for (const name of await readdir(installed)) {
    if (!name.startsWith("."))
      await symlink(join(installed, name), join(packages, name), "junction");
  }
}
