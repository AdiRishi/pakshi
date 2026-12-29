import { openAsOwner, openSite, siteOf } from "./studio.ts";

export const guides = siteOf({
  collections: {
    courses: { made: "content", fields: { guide: { kind: "file" } } },
  },
});

export async function publishGuide() {
  await openSite(guides);
  const owner = await openAsOwner();
  const file = await owner.upload(
    new File(["%PDF-1.4"], "guide.pdf", { type: "application/pdf" }),
    {
      accepts: { image: false, types: null, maxMb: null },
    },
  );
  await owner.call("media.add", { ids: [file.id] });
  const { medium } = await owner.call("media.open", { id: file.id });
  return medium.url;
}
