import type { Plugin, PluginOption, ResolvedConfig } from "vite";

/** The plugins in a list that can have lists in it. A promise stays out, because nobody can wait here. */
export const pluginsIn = (option: PluginOption): readonly Plugin[] =>
  Array.isArray(option)
    ? option.flatMap(pluginsIn)
    : option instanceof Object && "name" in option
      ? [option]
      : [];

/** Whether the app brings Cloudflare's plugin itself. Pakshi brings `ours` for a site without one. */
export const hasOwnCloudflare = (
  plugins: readonly PluginOption[] = [],
  ours: ReadonlySet<object>,
) =>
  plugins
    .flatMap(pluginsIn)
    .some((plugin) => plugin.name === "vite-plugin-cloudflare" && !ours.has(plugin));

export const hasTanStack = ({ plugins }: Pick<ResolvedConfig, "plugins">) =>
  plugins.some(({ name }) => name.startsWith("tanstack-start"));
