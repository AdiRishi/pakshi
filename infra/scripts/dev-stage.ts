import { checkoutStage } from "../src/dev-stages.ts";

process.stdout.write(`${checkoutStage(process.cwd())}\n`);
