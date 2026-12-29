/**
 * Turns the WordPress export of the old site into the files that `pakshi import` reads.
 * `archive/export.xml` and `archive/uploads` come from the old site, `archive/import` goes out.
 */
import { copyFile, mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";

import { XMLParser } from "fast-xml-parser";
import { z } from "zod";

const oldSite = "https://www.lavigie.example";
const folder = join(import.meta.dirname, "../archive");

const sections = new Map([
  ["politique", "Politique"],
  ["economie", "Économie"],
  ["societe", "Société"],
  ["sport", "Sport"],
  ["culture", "Culture"],
]);

const item = z.object({
  title: z.string(),
  link: z.string(),
  "dc:creator": z.string(),
  "content:encoded": z.string(),
  "excerpt:encoded": z.string(),
  "wp:post_id": z.string(),
  "wp:post_date": z.string(),
  "wp:post_name": z.string(),
  "wp:status": z.string(),
  "wp:post_type": z.string(),
  "wp:attachment_url": z.string().optional(),
  category: z.array(z.object({ "@_domain": z.string(), "@_nicename": z.string() })).default([]),
  "wp:postmeta": z
    .array(z.object({ "wp:meta_key": z.string(), "wp:meta_value": z.string() }))
    .default([]),
});

const wordpress = z.object({
  rss: z.object({
    channel: z.object({
      "wp:author": z.array(
        z.object({ "wp:author_login": z.string(), "wp:author_display_name": z.string() }),
      ),
      item: z.array(item),
    }),
  }),
});

type Item = z.infer<typeof item>;

const lists = ["item", "category", "wp:author", "wp:postmeta"];
const parser = new XMLParser({
  ignoreAttributes: false,
  parseTagValue: false,
  isArray: (name) => lists.includes(name),
});
const { channel } = wordpress.parse(
  parser.parse(await readFile(join(folder, "export.xml"), "utf8")),
).rss;

const meta = (post: Item, key: string) =>
  post["wp:postmeta"].find((entry) => entry["wp:meta_key"] === key)?.["wp:meta_value"];
const terms = (post: Item, domain: string) =>
  post.category.filter((term) => term["@_domain"] === domain).map((term) => term["@_nicename"]);

const problems: string[] = [];
const pictures = new Map(
  channel.item
    .filter((entry) => entry["wp:post_type"] === "attachment")
    .map((entry) => [entry["wp:post_id"], entry]),
);
const topics = new Set(
  (await readdir(join(folder, "../edition/topics"))).map((file) => basename(file, ".json")),
);

const output = join(folder, "import");
await rm(output, { recursive: true, force: true });
await mkdir(join(output, "authors"), { recursive: true });
await mkdir(join(output, "stories"), { recursive: true });

interface Entry {
  readonly fields: Record<string, z.core.util.JSONType>;
  readonly publishedAt?: string;
  readonly oldAddresses: readonly string[];
}

const write = (path: string, entry: Entry) =>
  writeFile(join(output, path), `${JSON.stringify(entry, null, 2)}\n`);

/** Copies a picture beside the stories, and returns the name that it has there. */
async function take(address: string) {
  const path = new URL(address, oldSite).pathname.replace("/wp-content/uploads/", "");
  const name = path.replaceAll("/", "-");
  await copyFile(join(folder, "uploads", path), join(output, "stories", name));
  return name;
}

/** WordPress keeps paragraphs as empty lines, and a caption as a shortcode around its picture. */
async function toHtml(text: string) {
  let html = text
    .replace(/\[caption[^\]]*\](<img[^>]*>)\s*(.*?)\[\/caption\]/gs, "$1\n\n<i>$2</i>")
    .replaceAll(`href="${oldSite}/`, 'href="/');
  for (const [tag, source = ""] of html.matchAll(/<img[^>]*src="([^"]+)"[^>]*>/g)) {
    const alt = /alt="([^"]*)"/.exec(tag)?.[1] ?? "";
    html = html.replace(tag, `<img src="${await take(source)}" alt="${alt}">`);
  }
  return html
    .split(/\n\s*\n/)
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => (/^<(img|blockquote|ul|ol|h\d|p)\b/.test(part) ? part : `<p>${part}</p>`))
    .join("\n");
}

for (const author of channel["wp:author"])
  await write(`authors/${author["wp:author_login"]}.json`, {
    fields: { name: author["wp:author_display_name"] },
    oldAddresses: [`/author/${author["wp:author_login"]}/`],
  });

const slugs = new Set<string>();
const posts = channel.item.filter(
  (entry) => entry["wp:post_type"] === "post" && entry["wp:status"] === "publish",
);
for (const post of posts) {
  const [day = "", time = ""] = post["wp:post_date"].split(" ");
  const name = post["wp:post_name"];
  const { pathname } = new URL(post.link);
  const section = terms(post, "category")
    .map((term) => sections.get(term))
    .find(Boolean);
  if (!section) {
    problems.push(`${pathname} has no section that we know: ${terms(post, "category").join(", ")}`);
    continue;
  }
  for (const tag of terms(post, "post_tag"))
    if (!topics.has(tag)) problems.push(`${pathname} has the tag "${tag}", which is no topic`);

  // WordPress allowed the same name on two days, and here an address belongs to one story.
  const slug = slugs.has(name) ? `${name}-${day.slice(0, 4)}` : name;
  slugs.add(slug);

  const picture = pictures.get(meta(post, "_thumbnail_id") ?? "");
  const address = picture?.["wp:attachment_url"];
  if (!address) problems.push(`${pathname} has no photo`);

  await write(`stories/${day}-${name}.json`, {
    fields: {
      title: post.title.replace(/ (?=[:;!?])/g, "\u00a0"),
      slug,
      standfirst: post["excerpt:encoded"] || null,
      section,
      photo:
        picture && address
          ? { file: await take(address), alt: meta(picture, "_wp_attachment_image_alt") ?? "" }
          : null,
      photoCredit: picture?.["excerpt:encoded"] || null,
      authorIds: [post["dc:creator"]],
      topicIds: terms(post, "post_tag").filter((tag) => topics.has(tag)),
      body: await toHtml(post["content:encoded"]),
    },
    publishedAt: `${day}T${time.slice(0, 5)}`,
    oldAddresses: [pathname],
  });
}

console.log(`${posts.length} stories and ${channel["wp:author"].length} authors in ${output}`);
for (const problem of problems) console.log(`- ${problem}`);
