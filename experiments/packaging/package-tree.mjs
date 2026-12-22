function branches(directories, prefix = "") {
  const names = [...directories.keys()].sort()
  return names.flatMap((name, index) => {
    const last = index === names.length - 1
    return [
      prefix + (last ? "└── " : "├── ") + name + "/",
      ...branches(directories.get(name), prefix + (last ? "    " : "│   ")),
    ]
  })
}

export function packageTree(paths) {
  const root = new Map()
  for (const path of paths) {
    let directory = root
    for (const name of path.split("/")) {
      if (!directory.has(name)) directory.set(name, new Map())
      directory = directory.get(name)
    }
  }

  return [
    "```text",
    "pakshi/",
    ...branches(root),
    "```",
    "",
    `${paths.size} proposed workspaces.`,
  ].join("\n")
}
