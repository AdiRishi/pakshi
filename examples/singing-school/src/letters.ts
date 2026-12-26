import { site } from "./site";

/** Sends one letter to fifty students, and returns where the next fifty start. */
export async function sendSome(letterId: string, cursor: string | null) {
  const letter = await site.system.data.letters.get({ id: letterId });
  if (!letter) return null;
  const { items, nextCursor } = await site.system.accounts.list({
    where: { wantsLetters: true },
    limit: 50,
    cursor,
  });
  for (const { id: accountId, email } of items) {
    await site.system.data.letterLinks.upsert({ accountId }, {});
    const found = await site.system.data.letterLinks.get({ accountId }, { withPrivate: true });
    if (!found) continue;
    await site.system.email.send({
      to: email,
      subject: letter.subject,
      text: `${letter.text}\n\nNo more letters? One click is enough: ${found.link.url}`,
      unsubscribe: found.link.url,
      once: `letter:${letterId}:${accountId}`,
    });
  }
  return nextCursor;
}

export const isLetterLink = async (token: string) =>
  (await site.system.data.letterLinks.get({ link: token })) !== null;

/** The private link in each letter is enough. Nobody has to sign in. `false` if there is no such link. */
export async function chooseLetters(token: string, wantsLetters: boolean) {
  const link = await site.system.data.letterLinks.get({ link: token });
  if (link) await site.system.accounts.update(link.accountId, { wantsLetters });
  return link !== null;
}
