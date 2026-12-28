import { expect, it } from "vitest";

import { cloudflareDiagnostic } from "../../src/host/diagnostics.ts";

const token = "simulated-secret";

it("reports only the status and codes from the final cf deployment error", () => {
  const message = `Authorization: Bearer ${token}`;
  const failure = JSON.stringify({
    error: { kind: "api", message, status: 500, errors: [{ code: 10013, message }], messages: [] },
  });
  const diagnostic = cloudflareDiagnostic({
    stdout: message,
    stderr: `Uploading the Worker\n${message}\n${failure}\r\n\n`,
  });
  expect(diagnostic).toContain("HTTP 500, code 10013");
  expect(diagnostic).not.toContain(token);
});

it("ignores earlier API errors if cf stops without a final diagnostic", () => {
  const warning = JSON.stringify({ error: { kind: "api", status: 403, errors: [] } });
  expect(cloudflareDiagnostic({ stderr: `${warning}\nUpload interrupted\n` })).toBe("");
});
