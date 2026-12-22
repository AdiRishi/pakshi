type Requirement = "database" | "email" | "payments"

type ModulePlan = {
  requires: readonly Requirement[]
}

export function forms(options: { notify?: string } = {}) {
  return {
    notify: options.notify,
    requires: options.notify ? ["database", "email"] : ["database"],
  } satisfies ModulePlan & { notify: string | undefined }
}

export function checkout() {
  return { requires: ["database", "payments"] } satisfies ModulePlan
}

export function missingProviders(
  modules: Record<string, ModulePlan>,
  provided: readonly Requirement[],
) {
  return Object.entries(modules).flatMap(([name, mod]) =>
    mod.requires
      .filter((need) => !provided.includes(need))
      .map((need) => ({ module: name, missing: need })),
  )
}
