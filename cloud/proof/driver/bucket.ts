/** The address of R2's S3 API, for the bucket with the builds. */
export const isBucketAddress = (address: string) =>
  new URL(address).hostname.endsWith(".r2.cloudflarestorage.com");

const contentsOf = ({ key, size, uploaded }: R2Object) =>
  `<Contents><Key>${key}</Key><LastModified>${uploaded.toISOString()}</LastModified><Size>${size}</Size></Contents>`;

/**
 * Answers as R2's S3 API does, for whoever is signed in and can't make keys for that. The bucket
 * itself compares the hashes and lets one of two writers win. Nobody checks the signatures here.
 */
export async function askBucket(request: Request, bucket: R2Bucket) {
  const { pathname, searchParams } = new URL(request.url);
  const { method, headers } = request;
  // After the name of the bucket.
  const key = pathname.split("/").slice(2).join("/");
  if (method === "GET" && key === "") {
    const cursor = searchParams.get("continuation-token");
    const delimiter = searchParams.get("delimiter");
    const found = await bucket.list({
      prefix: searchParams.get("prefix") ?? "",
      ...(cursor && { cursor }),
      ...(delimiter && { delimiter }),
    });
    const next = found.truncated
      ? `<NextContinuationToken>${found.cursor}</NextContinuationToken>`
      : "";
    const folders = found.delimitedPrefixes.map(
      (folder) => `<CommonPrefixes><Prefix>${folder}</Prefix></CommonPrefixes>`,
    );
    return new Response(
      `<ListBucketResult>${found.objects.map(contentsOf).join("")}${folders.join("")}${next}</ListBucketResult>`,
    );
  }
  if (method === "GET") {
    const found = await bucket.get(key);
    return found
      ? new Response(found.body, { headers: { ETag: found.httpEtag } })
      : new Response(null, { status: 404 });
  }
  if (method === "DELETE") {
    await bucket.delete(key);
    return new Response(null, { status: 204 });
  }
  const hash = headers.get("x-amz-checksum-sha256");
  try {
    const written = await bucket.put(key, await request.arrayBuffer(), {
      onlyIf: headers,
      ...(hash && { sha256: Uint8Array.from(atob(hash), (letter) => letter.charCodeAt(0)) }),
    });
    return new Response(null, { status: written ? 200 : 412 });
  } catch (error) {
    return new Response(`<Error><Message>${String(error)}</Message></Error>`, { status: 400 });
  }
}
