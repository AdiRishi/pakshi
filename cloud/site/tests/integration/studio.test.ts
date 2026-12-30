import { expect, it } from "vitest";

import { takeSite } from "../../src/pages/site";
import { intercept, invite, reviewOffer } from "../cloud";

it("keeps a live site with the sender until Studio confirms the ownership change", async () => {
  const sender = await invite("painter");
  const recipient = await invite("gallery");
  await sender.deploy("one");
  await sender.ask((cloud) =>
    cloud.transfer.start({
      params: sender.params,
      payload: { organization: "Organization of gallery" },
    }),
  );
  const offer = await reviewOffer(recipient, sender);
  const restore = intercept(({ url }) =>
    url.includes("/deploy/studio-ownership")
      ? Response.json({ refused: "Studio unavailable." }, { status: 422 })
      : undefined,
  );
  const take = () => recipient.visitor.run(() => takeSite(offer));
  expect(await take()).toMatchObject({ ok: false });
  expect(await sender.status()).toMatchObject({ name: offer.name });
  restore();
  expect(await take()).toMatchObject({ ok: true });
});
