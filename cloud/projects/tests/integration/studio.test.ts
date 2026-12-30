import { expect, it } from "vitest";

import { buildOf, foundBy, openWalks } from "../project.ts";

const input = { email: "curator@example.org", replace: null, ownership: 1 };
const mail = { email: { from: "Walks <walks@example.org>" } };
const allowed = async () => true;

it("synchronizes a first deployment after transfer and refuses an older generation", async () => {
  const walks = await openWalks();
  const { cloud, project } = walks;
  foundBy(await cloud.advanceOwnership(project, 1, allowed));
  foundBy(await walks.deploy(buildOf("one", mail)));
  const { invitation } = foundBy(await cloud.inviteFirstOwner(project, input, allowed));
  expect(invitation.status).toBe("queued");
  foundBy(await cloud.advanceOwnership(project, 1, allowed));
  expect(await cloud.inviteFirstOwner(project, input, allowed)).toEqual({
    status: "done",
    invitation: { ...invitation, status: "pending" },
  });
  foundBy(await cloud.advanceOwnership(project, 2, allowed));
  expect(await cloud.inviteFirstOwner(project, input, allowed)).toMatchObject({
    status: "refused",
  });
  expect(await cloud.inviteFirstOwner(project, { ...input, ownership: 2 }, allowed)).toMatchObject({
    status: "done",
    invitation: { status: "queued" },
  });
});

it("never passes a private handoff to a hosted caller", async () => {
  const walks = await openWalks();
  foundBy(await walks.deploy(buildOf("one", mail)));
  const cloud = walks.cloudWith(async (url, init) => {
    const request = new Request(url, init);
    if (request.url.endsWith("/deploy/first-owner"))
      return Response.json({
        status: "handoff",
        url: "https://private.example/",
        id: "id",
        expiresAt: 1,
      });
    return walks.account.fetch(request);
  });
  const result = await cloud.inviteFirstOwner(walks.project, input, allowed);
  expect(result).toMatchObject({ status: "refused" });
  expect(JSON.stringify(result)).not.toContain("private.example");
});
