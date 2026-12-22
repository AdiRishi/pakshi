import { emailOTP } from "better-auth/plugins/email-otp"
import { organization } from "better-auth/plugins/organization"

import { createAccessControl } from "better-auth/plugins/access"
import {
  adminAc,
  defaultStatements,
  defaultRoles,
  ownerAc,
} from "better-auth/plugins/organization/access"

const ac = createAccessControl({ ...defaultStatements, project: ["deploy"] })
const roles = {
  ...defaultRoles,
  admin: ac.newRole({ ...adminAc.statements, project: ["deploy"] }),
  owner: ac.newRole({ ...ownerAc.statements, project: ["deploy"] }),
}

export function options(directory, deliver) {
  const scope = directory === "customer" ? "customer" : "staff"
  return {
    user: { modelName: scope + "_user" },
    account: { modelName: scope + "_account" },
    session: { modelName: scope + "_session", cookieCache: { enabled: false } },
    verification: { modelName: scope + "_verification" },
    advanced: { cookiePrefix: "pakshi-" + scope },
    plugins: [
      emailOTP({
        disableSignUp: scope === "staff",
        storeOTP: "hashed",
        sendVerificationOTP: deliver,
      }),
      ...(directory === "cloud"
        ? [organization({ allowUserToCreateOrganization: false, ac, roles })]
        : []),
    ],
  }
}
