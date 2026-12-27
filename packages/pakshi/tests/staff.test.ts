import { createStaffClient, StaffCallFailed, StaffRefusal } from "pakshi/staff";
import { afterEach, expect, it, vi } from "vitest";

afterEach(() => void vi.unstubAllGlobals());

it("lets an app distinguish a role refusal from a lost reply when recording attendance", async () => {
  const staff = createStaffClient();
  const mark = () =>
    staff.call("records.run_action", {
      collection: "classes",
      id: "ceramics",
      language: "en",
      action: "attend",
      input: { student: "Aya" },
    });
  vi.stubGlobal("fetch", async () =>
    Response.json({
      refused: { _tag: "Refusal", code: "not_allowed", message: "You can only read this class." },
    }),
  );
  await expect(mark()).rejects.toSatisfy(
    (error: Error) => error instanceof StaffRefusal && error.code === "not_allowed",
  );

  vi.stubGlobal("fetch", async () => Response.json(null, { status: 502 }));
  await expect(mark()).rejects.toBeInstanceOf(StaffCallFailed);
});
