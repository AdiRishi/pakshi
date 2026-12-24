import type { OrganizationRole } from "@repo/cloud-contract";
import { operatorSchema } from "@repo/domains";

import { RegistryError } from "./database.ts";

export interface Destination {
  account: string;
  organization: string;
}

export function organizationDirectory(db: D1Database) {
  async function createOrganization(input: Destination) {
    const organization = operatorSchema.parse(input.organization);
    const account = operatorSchema.parse(input.account);
    const [insert] = await db.batch([
      db
        .prepare("INSERT INTO cloud_organization VALUES (?) ON CONFLICT DO NOTHING")
        .bind(organization),
      db
        .prepare(`INSERT INTO cloud_member (organization, account, role)
        SELECT ?, ?, 'owner' WHERE changes() = 1`)
        .bind(organization, account),
    ]);
    if (!insert?.meta.changes) throw new RegistryError(409, "Organization already exists.");
    return { organization };
  }

  async function organizations(account: string) {
    const result = await db
      .prepare(`SELECT organization, role FROM cloud_member
      WHERE account = ? AND role <> 'guest' ORDER BY organization`)
      .bind(account)
      .all<{ organization: string; role: OrganizationRole }>();
    return result.results;
  }

  async function setMember(input: Destination & { member: string; role: OrganizationRole | null }) {
    const { organization, account, role } = input;
    const member = operatorSchema.parse(input.member);
    const owner =
      "EXISTS (SELECT 1 FROM cloud_member WHERE organization = ?1 AND account = ?2 AND role = 'owner')";
    const anotherOwner =
      "EXISTS (SELECT 1 FROM cloud_member WHERE organization = ?1 AND account <> ?3 AND role = 'owner')";
    const statement =
      role === null
        ? db
            .prepare(`DELETE FROM cloud_member WHERE organization = ?1 AND account = ?3
          AND ${owner} AND (role <> 'owner' OR ${anotherOwner})`)
            .bind(organization, account, member)
        : db
            .prepare(`INSERT INTO cloud_member (organization, account, role)
          SELECT ?1, ?3, ?4 WHERE ${owner}
          ON CONFLICT(organization, account) DO UPDATE SET role = excluded.role
          WHERE role <> 'owner' OR excluded.role = 'owner' OR ${anotherOwner}`)
            .bind(organization, account, member, role);
    const result = await statement.run();
    if (!result.meta.changes) {
      if (!(await db.prepare(`SELECT 1 WHERE ${owner}`).bind(organization, account).first())) {
        throw new RegistryError(403, `Only an owner can manage members of ${organization}.`);
      }
      throw new RegistryError(409, "Check the membership and keep at least one owner.");
    }
  }

  return { createOrganization, organizations, setMember };
}
