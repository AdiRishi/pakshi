import { action, field, query } from "pakshi";

import { orNotFound, orRefuse, refusals } from "../command/answers";
import { choices, decide, viewRecovery } from "../projects/succession";

const target = { name: field.text(), operator: field.boolean() };
export const openRecovery = query({
  signedIn: true,
  input: target,
  run: ({ account, input }) => orNotFound(viewRecovery(account, input)),
});

export const changeRecovery = action({
  signedIn: true,
  refusals,
  input: {
    ...target,
    projectId: field.text(),
    ownership: field.number(),
    claim: field.text({ optional: true }),
    choice: field.select({ options: choices }),
    email: field.text({ format: "email", optional: true }),
    displaced: field.text({ format: "email", optional: true }),
    reason: field.text({ optional: true, maxLength: 500 }),
    method: field.select({ options: ["contact", "records"], optional: true }),
    evidence: field.text({ optional: true, maxLength: 300, private: true }),
    verified: field.boolean(),
    invitation: field.text({ optional: true }),
    code: field.text({ optional: true, maxLength: 20, private: true }),
  },
  run: ({ account, input: { code, ...decision }, refuse }) =>
    orRefuse(refuse, () => decide(account, decision, code)),
});
