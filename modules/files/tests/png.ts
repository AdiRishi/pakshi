export const png = () =>
  new File(
    [
      Uint8Array.fromBase64(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAACAQAAAACx+ouKAAAADElEQVQI12NoYGgAAAIEAQEcETK/AAAAAElFTkSuQmCC",
      ),
    ],
    "owl.png",
    { type: "image/png" },
  );
