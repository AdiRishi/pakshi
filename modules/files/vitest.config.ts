import { moduleTests } from "@repo/testing/workers";

export default moduleTests({
  miniflare: {
    r2Buckets: ["FILES"],
    images: { binding: "IMAGES" },
  },
});
