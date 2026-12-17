// Bundles a test entry with `obsidian` swapped for test/obsidian-stub.ts, then runs it.
import esbuild from "esbuild";
import { spawnSync } from "child_process";
import { mkdirSync } from "fs";

const which = process.argv[2] ?? "unit";
mkdirSync("test/out", { recursive: true });
const outfile = `test/out/${which}.mjs`;
await esbuild.build({
	entryPoints: [`test/${which}.ts`],
	bundle: true,
	platform: "node",
	format: "esm",
	outfile,
	alias: { obsidian: "./test/obsidian-stub.ts" },
	logLevel: "warning",
	banner: { js: "import { createRequire } from \"module\"; const require = createRequire(import.meta.url);" },
});
const r = spawnSync(process.execPath, [outfile, ...process.argv.slice(3)], { stdio: "inherit" });
process.exit(r.status ?? 1);
