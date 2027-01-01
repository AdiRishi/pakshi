import { expect, it } from "vitest";

import { readProductsFile } from "../../src/rules/products-file.ts";

const read = (...rows: readonly string[]) => readProductsFile(rows.join("\n"), { currency: "GBP" });
const pounds = (minor: number) => ({ $money: [minor, "GBP"] });

it("reads a row for each size, and what the product has once from its first row", () => {
  const { products, mistakes } = read(
    "Product,Categories,Tags,Option 1,Value 1,Price,Stock,SKU,Weight in grams,Comment",
    'Moor jumper,"Clothes > Knitwear, Hats\\, gloves","wool, Winter",Size,S,£18.00,5,MJ-S,310,x',
    "Moor jumper,,,Size,M,19.5,,MJ-M,,",
    'Mug,,,,,"1,250.00",∞,,,',
  );
  expect(mistakes).toEqual([]);
  expect(products).toMatchObject([
    {
      title: "Moor jumper",
      categories: [["Clothes", "Knitwear"], ["Hats, gloves"]],
      tags: "wool, Winter",
      variants: [
        {
          options: [{ name: "Size", value: "S" }],
          price: pounds(1800),
          stock: 5,
          sku: "MJ-S",
          grams: 310,
        },
        {
          options: [{ name: "Size", value: "M" }],
          price: pounds(1950),
          grams: null,
        },
      ],
    },
    {
      title: "Mug",
      categories: [],
      variants: [{ options: [], price: pounds(125_000), stock: null }],
    },
  ]);
});

it("reads the file of a French Excel, where the comma belongs to the numbers", () => {
  const { products } = read("Product;Price;Stock", "Bol;1 234,50;3");
  expect(products).toMatchObject([
    { title: "Bol", variants: [{ price: pounds(123_450), stock: 3 }] },
  ]);
});

it("reads what Shopify exports, with the name in the first row only and more pictures below", () => {
  const { products, mistakes } = read(
    "Handle,Title,Body (HTML),Tags,Option1 Name,Option1 Value,Variant SKU,Variant Inventory Qty,Variant Price,Image Src",
    "scarf,Moor scarf,<p>Warm.</p>,wool,Colour,Moss,SC-1,2,30.00,https://cdn.example/1.jpg",
    "scarf,,,,,Rust,SC-2,0,30.00,https://cdn.example/2.jpg",
    "scarf,,,,,,,,,https://cdn.example/3.jpg",
    "mug,Mug,,,Title,Default Title,,4,9.00,",
  );
  expect(mistakes).toEqual([]);
  expect(products).toMatchObject([
    {
      title: "Moor scarf",
      slug: "scarf",
      pictures: [1, 2, 3].map((one) => `https://cdn.example/${one}.jpg`),
      variants: [
        { options: [{ name: "Colour", value: "Moss" }], stock: 2 },
        { options: [{ name: "Colour", value: "Rust" }], stock: 0 },
      ],
    },
    { title: "Mug", variants: [{ options: [], price: pounds(900), stock: 4 }] },
  ]);
});

it("names the line and the column of everything that is wrong", () => {
  const { mistakes } = read(
    "Product,Value 1,Price,Stock,SKU",
    "Jumper,S,cheap,5,A",
    "Jumper,s,18,many,A",
    ",,,,",
    "Hat,,,1,B",
  );
  expect(mistakes.map(({ line, column, is }) => [line, column, is])).toEqual([
    [2, "price", "not_a_price"],
    [3, "sku", "same_sku"],
    [3, "stock", "not_a_number"],
    [3, "value1", "same_size"],
    [5, "price", "no_price"],
  ]);
});

it("tells an empty cell from a column that the file doesn't have, and an empty stock is neither", () => {
  const [mug] = read("Product,Price,Stock,SKU", "Mug,9,,").products;
  expect(mug).toEqual({
    title: "Mug",
    slug: null,
    variants: [{ line: 2, price: pounds(900), sku: null }],
  });
});

it("keeps the decimal point in a semicolon file and refuses a different currency", () => {
  const { products, mistakes } = read("Product;Price;MRP", "Socks;12.50;GBP 15", "Hat;USD 20;£22");
  expect(products[0]?.variants).toMatchObject([{ price: pounds(1250), recommended: pounds(1500) }]);
  expect(mistakes).toMatchObject([{ line: 3, column: "price", is: "not_a_price" }]);
});

it("asks for the format of a price that can mean two, whatever divides the cells", () => {
  for (const divider of [",", ";"]) {
    const file = [`title${divider}price`, `cup${divider}"1.250"`].join("\n");
    const inDinars = (numberLocale?: string) =>
      readProductsFile(file, { currency: "KWD", numberLocale });
    const { products, mistakes } = inDinars();
    expect(products[0]?.variants[0]?.price).toBeNull();
    expect(mistakes).toMatchObject([
      { line: 2, column: "price", is: "not_a_price", read: { meanings: ["1.250", "1250"] } },
    ]);
    const priceIn = (locale: string) => inDinars(locale).products[0]?.variants[0]?.price;
    expect(priceIn("en")).toEqual({ $money: [1250, "KWD"] });
    expect(priceIn("de")).toEqual({ $money: [1_250_000, "KWD"] });
  }
});

it("reports the line with a spare cell before a decimal comma can shift the stock", () => {
  const { mistakes } = read("Product,Price,Stock", 'Cup,"12,50",3', "Mug,12,50,3");
  expect(mistakes).toMatchObject([{ line: 3, is: "extra_cells" }]);
});
