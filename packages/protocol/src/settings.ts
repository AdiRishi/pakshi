/** Every setting of a module starts with this. The host passes them on to the Runtime. */
export function settingPrefix(module: string) {
  return `PAKSHI_${module.replaceAll("-", "").toUpperCase()}_`;
}
