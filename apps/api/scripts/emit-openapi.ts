import { writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildApp } from "../src/http/app.js";

async function main(): Promise<void> {
  const app = await buildApp({ skipDb: true, disableReaper: true, loggerLevel: "silent" });
  try {
    await app.ready();
    const yamlSpec = app.swagger({ yaml: true });
    const scriptDir = path.dirname(fileURLToPath(import.meta.url));
    const outputPath = path.resolve(scriptDir, "../../../openapi.yaml");
    await writeFile(outputPath, yamlSpec, "utf8");
    process.stdout.write(`Wrote OpenAPI 3.1 spec to ${outputPath}\n`);
  } finally {
    await app.close();
  }
}

main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  process.stderr.write(`Failed to emit OpenAPI spec: ${message}\n`);
  process.exit(1);
});
