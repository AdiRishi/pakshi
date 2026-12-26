import type { Json } from "@repo/definition/wire";
import { useState } from "react";

import type { EditProps } from "../../fields/edit.tsx";
import { readItems, type Item, type Values } from "../../fields/values.ts";
import { useCan } from "../../shell/me.ts";
import { ProductStock } from "./product-stock.tsx";
import { VariantsField } from "./variants-field.tsx";

/** What a product comes in, with the prices, and how many there are of each. */
export function ProductVariants({
  id,
  values,
  field,
  ...props
}: EditProps & { id: string; values: Values }) {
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
  const canCount = useCan()("stock.edit");
  if (field.kind !== "list") return null;
  return (
    <div className="grid grid-cols-1 gap-8">
      <VariantsField
        {...props}
        field={field}
        pictures={values.images}
        variants={variants}
        change={(how) => props.onChange((now) => how(read(now)))}
      />
      {canCount && <ProductStock product={id} variants={variants} />}
    </div>
  );
}
