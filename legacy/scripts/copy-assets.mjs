import { copyFile, mkdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "src", "db", "schema.sql");
const target = join(root, "dist", "db", "schema.sql");

await mkdir(dirname(target), { recursive: true });
await copyFile(source, target);
console.log("assets copied: src/db/schema.sql -> dist/db/schema.sql");
