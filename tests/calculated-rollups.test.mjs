import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import esbuild from "esbuild";

const tempDir = await mkdtemp(path.join(os.tmpdir(), "health-md-calculated-rollups-"));
after(() => rm(tempDir, { recursive: true, force: true }));
const source = (file) => JSON.stringify(path.join(process.cwd(), "src", file));
const harness = path.join(tempDir, "harness.ts");
const outfile = path.join(tempDir, "harness.mjs");
await writeFile(harness, `
export { calculateRollups, withCalculatedRollups, workoutMetrics } from ${source("calculated-rollups.ts")};
export { parseJSON } from ${source("parsers/json-parser.ts")};
export { parseCSV } from ${source("parsers/csv-parser.ts")};
export { parseFrontmatter, parseMarkdown } from ${source("parsers/markdown-parser.ts")};
export { parseRollupJSON } from ${source("parsers/rollup-parser.ts")};
export { ROLLUP_RULE_GROUPS } from ${source("rollup-rules.ts")};
`);
await esbuild.build({ entryPoints: [harness], bundle: true, platform: "node", format: "esm", outfile, logLevel: "silent" });
const lib = await import(pathToFileURL(outfile).href);

const read = (file) => readFile(path.join(process.cwd(), file), "utf8");
const day = (date, canonicalMetrics, extra = {}) => ({ type: "health-data", date, canonicalMetrics, ...extra });
const find = (rollups, period, id) => rollups.find((rollup) => rollup.rollupPeriod === period && rollup.periodId === id);
const near = (actual, expected, tolerance, label) => assert.ok(Math.abs(actual - expected) <= tolerance, `${label}: ${actual} vs ${expected}`);
const PARSERS = {
	".json": (text) => lib.parseJSON(text),
	".csv": (text) => lib.parseCSV(text)[0],
	".md": (text) => lib.parseMarkdown(text),
	"-bases.md": (text) => lib.parseMarkdown(text),
};

test("a one-day month repeats the app's own daily value for every numeric metric, in every format", async () => {
	const base = "tests/fixtures/schema-v7/lossless-day";
	const truth = lib.parseFrontmatter(await read(`${base}-bases.md`)).frontmatter;
	const minimum = { ".json": 190, ".csv": 170, ".md": 200, "-bases.md": 200 };
	for (const [suffix, parse] of Object.entries(PARSERS)) {
		const parsed = parse(await read(base + suffix));
		const { metrics } = find(lib.calculateRollups([parsed]), "monthly", parsed.date.slice(0, 7));
		let compared = 0;
		for (const { metrics: keys } of lib.ROLLUP_RULE_GROUPS) for (const [key] of keys) {
			const expected = Number(String(truth[key]).replace(/[,%]/g, ""));
			if (!metrics[key] || !Number.isFinite(expected)) continue;
			// The app truncates or rounds some daily values to whole numbers before summing them.
			const tolerance = String(truth[key]).includes(".") ? 0.051 : 1;
			near(Number(metrics[key].primaryValue), expected, tolerance, `${suffix} ${key}`);
			compared++;
		}
		assert.ok(compared >= minimum[suffix], `${suffix} compared only ${compared} metrics`);
	}
});

test("a calculated week matches the app's range summary of the same daily files", async () => {
	const root = "tests/fixtures/workout-range-rules-v12/apple-v11-workout-range-Metric-true-false/Health";
	const native = lib.parseRollupJSON(await read(`${root}/Rollups/Range/2026-03-15_to_2026-03-16.json`));
	for (const [suffix, parse] of Object.entries(PARSERS)) {
		const days = await Promise.all(["2026-03-15", "2026-03-16"].map(async (date) => parse(await read(`${root}/${date}${suffix}`))));
		const { metrics } = find(lib.calculateRollups(days), "monthly", "2026-03");
		for (const [key, expected] of Object.entries(native.metrics)) {
			// The app weights averages by each measured workout, which daily totals cannot reproduce.
			// Daily JSON also has no "workouts" type list.
			if (expected.rule === "weighted_average" || key === "workouts") continue;
			assert.equal(metrics[key]?.primaryValue, expected.primaryValue, `${suffix} ${key}`);
			assert.equal(metrics[key].rule, expected.rule);
		}
	}
});

test("JSON workouts produce the totals that the app writes to frontmatter", async () => {
	const base = "tests/fixtures/schema-v7/lossless-day";
	const truth = lib.parseFrontmatter(await read(`${base}-bases.md`)).frontmatter;
	const metrics = lib.workoutMetrics(lib.parseJSON(await read(`${base}.json`)).workouts);
	assert.equal(Object.keys(metrics).length, 15);
	for (const [key, value] of Object.entries(metrics)) near(value, Number(truth[key]), String(truth[key]).includes(".") ? 0.051 : 0.5, key);
});

test("sums, averages, extremes and latest follow the app's rules, with missing days ignored", () => {
	const metrics = find(lib.calculateRollups([
		day("2026-10-03", { steps: 3000, resting_heart_rate: 64, heart_rate_max: 150, weight_kg: 69 }),
		day("2026-10-01", { steps: 1000, resting_heart_rate: 60, heart_rate_max: 170, weight_kg: 70 }),
		day("2026-10-02", { heart_rate_max: 120 }),
	]), "monthly", "2026-10").metrics;
	assert.equal(metrics.steps.primaryValue, 4000);
	assert.equal(metrics.steps.daysCounted, 2);
	assert.equal(metrics.steps.statistics.daily_average, 2000);
	assert.equal(metrics.resting_heart_rate.primaryValue, 62);
	assert.equal(metrics.heart_rate_max.primaryValue, 170);
	assert.equal(metrics.weight_kg.primaryValue, 69);
});

test("windows are ISO weeks, calendar months and years, with coverage", () => {
	const rollups = lib.calculateRollups([day("2026-12-31", { steps: 1 }), day("2027-01-01", { steps: 2 }), day("2027-01-04", { steps: 4 }), day("not-a-date", { steps: 8 })]);
	const week = find(rollups, "weekly", "2026-W53");
	assert.deepEqual([week.startDate, week.endDate, week.daysCounted, week.daysExpected], ["2026-12-28", "2027-01-03", 2, 7]);
	assert.equal(week.metrics.steps.primaryValue, 3);
	assert.equal(find(rollups, "weekly", "2027-W01").metrics.steps.primaryValue, 4);
	assert.equal(find(rollups, "monthly", "2027-01").endDate, "2027-01-31");
	assert.equal(find(rollups, "yearly", "2026").daysExpected, 365);
	assert.equal(rollups.length, 6);
	assert.equal(find(lib.calculateRollups([day("2028-02-01", { steps: 1 })]), "monthly", "2028-02").daysExpected, 29);
});

test("bedtimes on both sides of midnight average to midnight", () => {
	const bedtime = (...times) => find(lib.calculateRollups(times.map((time, index) => day(`2026-10-0${index + 1}`, { sleep_bedtime: time }))), "monthly", "2026-10").metrics.sleep_bedtime;
	const late = bedtime("23:30", "00:30");
	assert.equal(late.primaryValue, "00:00");
	assert.equal(late.statistics.earliest_time, "23:30");
	assert.equal(bedtime("22:00", "23:00").primaryValue, "22:30");
});

test("a period that mixes sleep modes keeps other metrics and leaves sleep out", () => {
	const morning = { sleep: { sleepStages: [] }, timeContext: { sleep_day_attribution: "morning_ends" } };
	const metrics = { steps: 100, sleep_total_hours: 8 };
	const mixed = find(lib.calculateRollups([day("2026-10-01", metrics, { sleep: { sleepStages: [] } }), day("2026-10-02", metrics, morning)]), "monthly", "2026-10");
	assert.equal(mixed.metrics.steps.primaryValue, 200);
	assert.equal(mixed.metrics.sleep_total_hours, undefined);
	assert.match(mixed.note, /Sleep is left out/);
	const same = find(lib.calculateRollups([day("2026-10-01", metrics, morning), day("2026-10-02", metrics, morning)]), "monthly", "2026-10");
	assert.equal(same.metrics.sleep_total_hours.primaryValue, 16);
	assert.equal(same.note, undefined);
});

test("metrics without a rule or with mixed units are left out", () => {
	const metrics = find(lib.calculateRollups([
		day("2026-10-01", { steps: 1, weight_kg: 70, whoop_strain: 9 }, { units: { weight_kg: "kg" } }),
		day("2026-10-02", { steps: 1, weight_kg: 154 }, { units: { weight_kg: "lb" } }),
	]), "monthly", "2026-10").metrics;
	assert.deepEqual(Object.keys(metrics), ["steps"]);
});

test("exported summaries win unless the daily files cover more days", () => {
	const exported = (periodId, daysCounted) => ({ rollupPeriod: "monthly", periodId, daysCounted, metrics: {} });
	const calculated = lib.calculateRollups(["2026-07-01", "2026-08-01", "2026-08-02", "2026-09-01"].map((date) => day(date, { steps: 1 })));
	const range = { rollupPeriod: "range", periodId: "2026-08-01_to_2026-08-02", daysCounted: 1 };
	const monthly = withMonths(lib.withCalculatedRollups([exported("2026-07", 31), exported("2026-08", 1), range], calculated));
	assert.deepEqual(monthly, { "2026-07": false, "2026-08": true, "2026-09": true });
	function withMonths(rollups) {
		assert.ok(rollups.includes(range));
		return Object.fromEntries(rollups.filter((rollup) => rollup.rollupPeriod === "monthly").map((rollup) => [rollup.periodId, rollup.calculated === true]));
	}
});

test("known mistakes in the app's published rules are corrected, even when the vault's dictionary repeats them", () => {
	const entry = (canonicalKey, primary, extra) => ({ key: canonicalKey, canonicalKey, rollup: { primary, statistics: [primary] }, ...extra });
	const dictionary = { entries: [entry("workout_max_heart_rate", "sum", { displayName: "Top HR" }), entry("custom_metric", "maximum"), entry("hidden_metric", "none")] };
	const values = (heart, light) => ({ workout_max_heart_rate: heart, workout_min_heart_rate: heart, time_in_daylight_min: light, custom_metric: heart, hidden_metric: 1 });
	const { metrics } = find(lib.calculateRollups([day("2026-10-01", values(260, 30)), day("2026-10-02", values(250, 45))], dictionary), "monthly", "2026-10");
	assert.equal(metrics.workout_max_heart_rate.primaryValue, 260);
	assert.equal(metrics.workout_max_heart_rate.displayName, "Top HR");
	assert.equal(metrics.workout_min_heart_rate.primaryValue, 250);
	assert.equal(metrics.time_in_daylight_min.primaryValue, 75);
	assert.equal(metrics.custom_metric.primaryValue, 260);
	assert.equal(metrics.hidden_metric, undefined);
});
