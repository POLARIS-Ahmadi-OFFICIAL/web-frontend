#!/usr/bin/env node
// Copies the generated OpenAPI types from a sibling shared-types checkout.
//   npm run sync:api-types          refresh the copy
//   npm run check:api-types         fail if the copy is out of date
// Override the source with SHARED_TYPES_DIR=/path/to/shared-types.
import { existsSync, readFileSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const sharedTypes = process.env.SHARED_TYPES_DIR ?? resolve(root, "..", "shared-types");
const source = resolve(sharedTypes, "src/generated/api.ts");
const dest = resolve(root, "lib/generated/polaris-api.ts");
const check = process.argv.includes("--check");

if (!existsSync(source)) {
  const message = `shared-types not found at ${sharedTypes} (set SHARED_TYPES_DIR)`;
  if (check) {
    console.warn(`check:api-types skipped: ${message}`);
    process.exit(0);
  }
  console.error(message);
  process.exit(1);
}

const header =
  "// Copied from shared-types/src/generated/api.ts by scripts/sync-api-types.mjs.\n" +
  "// Do not edit: change shared-types/openapi/polaris-v1.yaml, then run npm run sync:api-types.\n";
const expected = header + readFileSync(source, "utf8");

if (check) {
  const current = existsSync(dest) ? readFileSync(dest, "utf8") : "";
  if (current !== expected) {
    console.error("lib/generated/polaris-api.ts is out of date with shared-types. Run: npm run sync:api-types");
    process.exit(1);
  }
  console.log("API types are in sync with shared-types.");
} else {
  mkdirSync(dirname(dest), { recursive: true });
  writeFileSync(dest, expected);
  console.log(`Wrote ${dest}`);
}
