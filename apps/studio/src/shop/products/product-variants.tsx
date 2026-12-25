import type { Json } from "@repo/definition";
import { useState } from "react";

import type { EditProps } from "../../fields/edit.tsx";
import { readItems, type Item } from "../../fields/values.ts";
import { ProductStock } from "./product-stock.tsx";
import { VariantsField } from "./variants-field.tsx";

/** What a product comes in, with the prices, and how many there are of each. */
export function ProductVariants({
  product,
  ...props
}: EditProps<"list"> & { product: string; pictures: Json | undefined }) {
  // A product always comes in something, also before anybody has written a price.
  const [first] = useState<Item>(() => ({
    id: crypto.randomUUID(),
    options: [],
    price: null,
    was: null,
    sku: null,
    image: null,
  }));
  const read = (now: Json | undefined) => {
    const items = readItems(now);
    return items.length ? items : [first];
  };
  const variants = read(props.value);
  return (
    <div className="grid grid-cols-1 gap-8">
      <VariantsField
        {...props}
        variants={variants}
        change={(how) => props.onChange((now) => how(read(now)))}
      />
      <ProductStock product={product} variants={variants} />
    </div>
  );
}
