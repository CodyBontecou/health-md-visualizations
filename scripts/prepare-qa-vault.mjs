// Build a throwaway Obsidian profile and vault for .argent/e2e tests.
// Usage: node scripts/prepare-qa-vault.mjs <new-or-previous-output-dir> [plugin-build-dir] [--daily-only]
// --daily-only leaves out the Rollups folder.
// Uses synthetic fixtures only and never touches the default Obsidian profile.
import { cp, mkdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dailyOnly = process.argv.includes("--daily-only");
const [out, build = repo] = process.argv.slice(2).filter((value) => value !== "--daily-only").map((value) => path.resolve(value));
if (!out) throw new Error("Pass an output directory");
const marker = path.join(out, ".health-md-qa-vault");
if (await stat(out).catch(() => null)) {
	await stat(marker).catch(() => { throw new Error(`${out} exists and was not made by this script`); });
	await rm(out, { recursive: true });
}
const vault = path.join(out, "vault");
const profile = path.join(out, "profile");
const write = async (file, value) => {
	await mkdir(path.dirname(file), { recursive: true });
	await writeFile(file, typeof value === "string" ? value : JSON.stringify(value, null, 2));
};
const fixture = (from, to) => cp(path.join(repo, from), path.join(vault, "Health", to), { recursive: true });

await write(marker, "");
await write(path.join(profile, "obsidian.json"), {
	vaults: { "0123456789abcdef": { path: vault, ts: Date.now(), open: true } },
	updateDisabled: true,
});

for (const month of ["2026-06", "2026-07", "2026-08"]) {
	await fixture(`examples/Health/Rollups/Monthly/${month}.json`, `Rollups/Monthly/${month}.json`);
}
await fixture("tests/fixtures/rollup-summary-v9/range-v9.json", "Rollups/Range/2026-07-06_to_2026-07-11.json");
for (const suffix of [".json", ".csv", ".md", "-bases.md"]) {
	await fixture(`tests/fixtures/rollup-summary-v11/native-apple-v11${suffix}`, `Rollups/Range/2026-10-31_to_2026-11-03${suffix}`);
}
await fixture("tests/fixtures/sleep-native-apple/selected-stages/2026-11-01.json", "2026-11-01.json");
for (const day of ["2026-10-28", "2026-10-29", "2026-10-30"]) {
	await fixture(`examples/Health/${day}.json`, `${day}.json`);
}

if (dailyOnly) await rm(path.join(vault, "Health/Rollups"), { recursive: true });

const block = (...lines) => ["```health-viz", ...lines, "```", ""].join("\n");
await write(path.join(vault, "QA Range.md"), block("type: rollup-explorer", "period: range"));
await write(path.join(vault, "QA Monthly.md"), block("type: rollup-explorer", "period: monthly", "metric: steps"));
await write(path.join(vault, "QA Daily.md"),
	block("type: metric-trend", "metric: steps") + "\n" + block("type: sleep-architecture"));

const plugin = path.join(vault, ".obsidian/plugins/health-md");
await mkdir(plugin, { recursive: true });
for (const file of ["main.js", "manifest.json", "styles.css"]) await cp(path.join(build, file), path.join(plugin, file));
await write(path.join(plugin, "data.json"), { dataFolder: "Health", filePattern: "*", dataFormat: "auto" });
await write(path.join(vault, ".obsidian/community-plugins.json"), ["health-md"]);
await write(path.join(vault, ".obsidian/app.json"), { defaultViewMode: "preview" });
console.log(JSON.stringify({ vault, profile }));
