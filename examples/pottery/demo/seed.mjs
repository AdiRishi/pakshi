export default async function seed({ staff, importFolder }) {
  await importFolder("shop/products", "goods", { publish: true });
  await importFolder("shop/products", "stock", { publish: true });

  const saveDelivery = (delivery) =>
    staff.call("shop.save_delivery", {
      id: crypto.randomUUID(),
      revision: 0,
      notTo: [],
      freeFrom: null,
      notFor: [],
      ...delivery,
    });
  await saveDelivery({
    name: { "en-GB": "Post within Britain" },
    help: { "en-GB": "We wrap each piece in wool and post it on Monday." },
    goesTo: ["GB"],
    collects: false,
    price: { by: "order", price: { $money: [500, "GBP"] } },
  });
  await saveDelivery({
    name: { "en-GB": "Pick up from the workshop" },
    help: {
      "en-GB":
        "Slake, Boathouse Yard, Whitby. Saturday and Sunday, 10 to 4. Wait for our email that your order is ready.",
    },
    goesTo: [],
    collects: true,
    price: { by: "order", price: { $money: [0, "GBP"] } },
  });

  return {
    title: "Slake seconds sale",
    steps: [
      "Open the celadon jug, read what is wrong with it and add it to the basket. Do the same with the indigo cup.",
      "Check out as buyer@example.com with a British address. Choose Post within Britain, pay £51.00 and keep the order page open.",
      "Open the shelf in a private window. The jug and the cup are taken.",
      "In Studio, open Orders, then the new order. Choose Send only a part and reduce the cup to zero. Enter JUG001, confirm the handover and mark parcel 1 as sent.",
      "Choose Pack last parcel. Enter CUP002 and send it the same way.",
      "Reload the order page. The jug is in the parcel with JUG001 and the cup in the one with CUP002.",
    ],
  };
}
