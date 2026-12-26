import { workerTests } from "@repo/testing/workers";

export default workerTests({
  miniflare: {
    r2Buckets: ["FILES"],
    images: { binding: "IMAGES" },
  },
});
