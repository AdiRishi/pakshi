import { openLedger, verifyDeployment, type Target } from "./ledger.ts";
import { connect, workerHost } from "./workers.ts";

export async function reconcile(
  { accountId, name, confirmNotSent }: Target & { confirmNotSent?: string | undefined },
  host = workerHost,
) {
  using resources = new DisposableStack();
  const ledger = openLedger(resources, { accountId, name }, "existing");
  const { owner, runtime, siteTarget, siteBinding, releases, switching, upgrading } = ledger.state;
  const runtimeName = name + "-runtime";
  const current = releases.at(-1);
  const pending = upgrading
    ? { worker: runtimeName, versionId: upgrading.versionId, clear: { upgrading: null } }
    : switching
      ? { worker: name, versionId: switching.versionId, clear: { switching: null } }
      : runtime && !runtime.id
        ? { worker: runtimeName, versionId: runtime.versionId, clear: { runtime: null } }
        : siteTarget && !runtime
          ? { worker: name, versionId: siteTarget, clear: { siteTarget: null } }
          : undefined;
  if (!pending) {
    if (confirmNotSent !== undefined)
      throw new Error("There is no pending activation for this site.");
    return { status: "none" } as const;
  }
  const { clear, ...activation } = pending;
  if (confirmNotSent === undefined) return { status: "pending", ...activation } as const;
  if (confirmNotSent !== activation.worker + "/" + activation.versionId)
    throw new Error("The confirmation must match the pending Worker and version.");

  const auth = { accountId, token: await host.cloudflareToken(accountId) };
  const liveRuntime = await host.activeDeployment(auth, runtimeName, owner);
  // Older ledgers kept only the binding version after the Runtime was staged.
  const firstBinding = !current && runtime && siteTarget;
  const liveSite = await host.activeDeployment(auth, name, owner, firstBinding ? "only" : "latest");
  const live = activation.worker === name ? liveSite : liveRuntime;
  if (upgrading?.id || live?.versionId === activation.versionId)
    throw new Error(
      upgrading && !upgrading.bindingsOnly
        ? "The pending Runtime version was already active. Retry pakshi upgrade."
        : "The pending version is already active. Retry the interrupted release.",
    );
  verifyDeployment(
    runtimeName,
    liveRuntime,
    runtime?.id ? { id: runtime.id, versionId: runtime.versionId } : undefined,
  );
  if (firstBinding) {
    if (liveSite?.versionId !== firstBinding)
      throw new Error("The original Site binding has changed.");
    ledger.save({ ...clear, siteTarget: null, siteBinding: liveSite });
  } else {
    verifyDeployment(name, liveSite, current ?? siteBinding ?? undefined);
    if (switching && (switching.schema || runtime?.workflows))
      await (await connect(ledger, host)).transition("cancel");
    ledger.save(clear);
  }
  return { status: "cleared", ...activation } as const;
}
