import { buildDirectory } from "../src/build.ts";
import { captureSource } from "../src/cloud/source/capture.ts";

/** Give a prebuilt test site the same source bundle that the Vite plugin writes. */
const project = process.argv[2];
if (!project) throw new Error("Name the hosted project.");
const finish = await captureSource(process.cwd(), project);
await finish(buildDirectory, new Set());
