import type {
  R2Bucket,
  R2GetOptions,
  R2ListOptions,
  R2Object,
  R2PutOptions,
} from "@cloudflare/workers-types";

/** Each site's archive can list and restore its own files even when invoice numbers coincide. */
export function isolatedBucket(real: R2Bucket) {
  const prefix = `${crypto.randomUUID()}/`;
  const keyOf = (key: string) => prefix + key;
  const local = (object: R2Object | null) =>
    object &&
    new Proxy(object, {
      get(target, name) {
        if (name === "key") return target.key.slice(prefix.length);
        const value = Reflect.get(target, name);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  return new Proxy(real, {
    get(bucket, name: keyof R2Bucket) {
      switch (name) {
        case "list":
          return async (options: R2ListOptions = {}) => {
            const page = await bucket.list({ ...options, prefix: keyOf(options.prefix ?? "") });
            return { ...page, objects: page.objects.map(local) };
          };
        case "delete":
          return (keys: string | string[]) =>
            bucket.delete(Array.isArray(keys) ? keys.map(keyOf) : keyOf(keys));
        case "put":
          return (key: string, value: Parameters<R2Bucket["put"]>[1], options?: R2PutOptions) =>
            bucket.put(keyOf(key), value, options).then(local);
        case "get":
          return (key: string, options?: R2GetOptions) =>
            bucket.get(keyOf(key), options).then(local);
        case "head":
          return (key: string) => bucket.head(keyOf(key)).then(local);
        default:
          throw new Error(`Unexpected bucket operation: ${name}`);
      }
    },
  });
}
