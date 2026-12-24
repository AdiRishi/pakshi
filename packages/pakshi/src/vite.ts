/** Makes the same source give the same build in any folder. Add it to `plugins` in vite.config.ts. */
export function pakshi() {
  let folder = "";
  return {
    name: "pakshi",
    configResolved({ root }: { readonly root: string }) {
      folder = JSON.stringify(root + "/").slice(1, -1);
    },
    transform: {
      // TanStack Start lists each route's full path here, and Vite names the file after its contents.
      filter: { id: /tanstack-start-manifest:v$/u },
      handler: (code: string) => ({ code: code.replaceAll(folder, ""), map: null }),
    },
  };
}
