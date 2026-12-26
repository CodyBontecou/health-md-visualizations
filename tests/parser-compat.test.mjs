import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { after, test } from "node:test";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import esbuild from "esbuild";

let tempDir;
let parsersPromise;

async function loadParsers() {
	if (parsersPromise) return parsersPromise;

	parsersPromise = (async () => {
		tempDir = await mkdtemp(path.join(os.tmpdir(), "health-md-parser-tests-"));
		const csvOutfile = path.join(tempDir, "csv-parser.mjs");
		const jsonOutfile = path.join(tempDir, "json-parser.mjs");
		const markdownOutfile = path.join(tempDir, "markdown-parser.mjs");
		const rollupOutfile = path.join(tempDir, "rollup-parser.mjs");
		const schemaOutfile = path.join(tempDir, "healthmd-schema.mjs");

		await Promise.all([
			esbuild.build({
				entryPoints: [path.join(process.cwd(), "src/parsers/csv-parser.ts")],
				bundle: true,
				platform: "node",
				format: "esm",
				outfile: csvOutfile,
				logLevel: "silent",
			}),
			esbuild.build({
				entryPoints: [path.join(process.cwd(), "src/parsers/json-parser.ts")],
				bundle: true,
				platform: "node",
				format: "esm",
				outfile: jsonOutfile,
				logLevel: "silent",
			}),
			esbuild.build({
				entryPoints: [path.join(process.cwd(), "src/parsers/markdown-parser.ts")],
				bundle: true,
				platform: "node",
				format: "esm",
				outfile: markdownOutfile,
				logLevel: "silent",
			}),
			esbuild.build({
				entryPoints: [path.join(process.cwd(), "src/parsers/rollup-parser.ts")],
				bundle: true,
				platform: "node",
				format: "esm",
				outfile: rollupOutfile,
				logLevel: "silent",
			}),
			esbuild.build({
				entryPoints: [path.join(process.cwd(), "src/healthmd-schema.ts")],
				bundle: true,
				platform: "node",
				format: "esm",
				outfile: schemaOutfile,
				logLevel: "silent",
			}),
		]);

		const [csvModule, jsonModule, markdownModule, rollupModule, schemaModule] = await Promise.all([
			import(pathToFileURL(csvOutfile).href),
			import(pathToFileURL(jsonOutfile).href),
			import(pathToFileURL(markdownOutfile).href),
			import(pathToFileURL(rollupOutfile).href),
			import(pathToFileURL(schemaOutfile).href),
		]);

		return {
			parseCSV: csvModule.parseCSV,
			parseJSON: jsonModule.parseJSON,
			parseRouteSidecar: jsonModule.parseRouteSidecar,
			parseMarkdown: markdownModule.parseMarkdown,
			parseRollupJSON: rollupModule.parseRollupJSON,
			parseRollupCSV: rollupModule.parseRollupCSV,
			parseRollupMarkdown: rollupModule.parseRollupMarkdown,
			detectJsonSchema: schemaModule.detectJsonSchema,
			detectCsvSchema: schemaModule.detectCsvSchema,
			detectFrontmatterSchema: schemaModule.detectFrontmatterSchema,
			parseHealthMetricDataDictionaryDetails: schemaModule.parseHealthMetricDataDictionaryDetails,
			SUPPORTED_HEALTHMD_SCHEMA_VERSION: schemaModule.SUPPORTED_HEALTHMD_SCHEMA_VERSION,
		};
	})();

	return parsersPromise;
}

after(async () => {
	if (tempDir) {
		await rm(tempDir, { recursive: true, force: true });
	}
});

function readV7Fixture(name) {
	return readFile(path.join(process.cwd(), "tests/fixtures/schema-v7", name), "utf8");
}

function readV8Fixture(name) {
	return readFile(path.join(process.cwd(), "tests/fixtures/schema-v8", name), "utf8");
}

function readRollupFixture(version, name) {
	return readFile(path.join(process.cwd(), `tests/fixtures/rollup-summary-v${version}`, name), "utf8");
}

function readV9RollupFixture(name) {
	return readRollupFixture(9, name);
}

test("JSON parser preserves the complete HealthDay data structure", async () => {
	const { parseJSON } = await loadParsers();
	const completeDay = {
		type: "health-data",
		date: "2026-03-17",
		sourcePaths: ["Health/2026-03-17.json"],
		units: "metric",
		activity: {
			steps: 14321,
			walkingRunningDistanceKm: 10.2,
			activeCalories: 640,
			exerciseMinutes: 55,
			vo2Max: 43.2,
			basalEnergyBurned: 1680,
			standHours: 12,
			flightsClimbed: 14,
			walkingRunningDistance: 10200,
		},
		heart: {
			averageHeartRate: 73,
			heartRateMin: 51,
			heartRateMax: 162,
			heartRateSamples: [
				{ timestamp: "2026-03-17T06:00:00", value: 58 },
				{ timestamp: "2026-03-17T06:05:00", value: 62 },
			],
			hrvSamples: [
				{ timestamp: "2026-03-17T06:00:00", value: 44 },
			],
			hrv: 44,
			restingHeartRate: 57,
			walkingHeartRateAverage: 89,
		},
		vitals: {
			bloodOxygenSamples: [
				{ timestamp: "2026-03-17T06:00:00", value: 96, percent: 96 },
			],
			respiratoryRateSamples: [
				{ timestamp: "2026-03-17T06:00:00", value: 14.5 },
			],
			bloodOxygenPercent: 97,
			respiratoryRate: 15,
			bloodOxygenAvg: 97,
			bloodOxygenMin: 94,
			bloodOxygenMax: 99,
			respiratoryRateAvg: 15,
			respiratoryRateMin: 12,
			respiratoryRateMax: 18,
		},
		sleep: {
			sleepStages: [
				{
					stage: "core",
					startDate: "2026-03-16T22:00:00",
					endDate: "2026-03-16T23:00:00",
					durationSeconds: 3600,
				},
			],
			totalDuration: 28800,
			totalDurationFormatted: "8h 0m",
			deepSleep: 5400,
			deepSleepFormatted: "1h 30m",
			remSleep: 7200,
			remSleepFormatted: "2h 0m",
			coreSleep: 15300,
			coreSleepFormatted: "4h 15m",
			awakeTime: 900,
			awakeTimeFormatted: "15m",
			bedtime: "22:00",
			bedtimeISO: "2026-03-16T22:00:00",
			wakeTime: "06:00",
			wakeTimeISO: "2026-03-17T06:00:00",
		},
		mobility: {
			walkingSpeed: 1.42,
			walkingAsymmetryPercentage: 1.2,
			walkingStepLength: 0.75,
			walkingDoubleSupportPercentage: 22.5,
			stairAscentSpeed: 0.55,
			stairDescentSpeed: 0.6,
		},
		workouts: [
			{
				type: "running",
				duration: 1800,
				durationFormatted: "30m",
				calories: 310,
				distance: 5000,
				distanceFormatted: "5.0 km",
				startTime: "06:30",
				startTimeISO: "2026-03-17T06:30:00",
				endTimeISO: "2026-03-17T07:00:00",
				avgPaceFormatted: "6:00/km",
				avgSpeedFormatted: "10.0 km/h",
				avgHeartRate: 142,
				maxHeartRate: 172,
				minHeartRate: 105,
				avgRunningCadence: 168,
				avgStrideLength: 1.05,
				avgGroundContactTime: 245,
				avgVerticalOscillation: 8.5,
				avgCyclingCadence: 0,
				avgPower: 240,
				maxPower: 410,
				elevationGainMeters: 48,
				elevationLossMeters: 42,
				laps: [
					{ index: 1, duration: 900, distance: 2500, paceFormatted: "6:00/km" },
				],
				splits: [
					{ index: 1, duration: 360, distance: 1000, paceFormatted: "6:00/km", avgHeartRate: 136 },
				],
				route: [
					{
						timestamp: "2026-03-17T06:30:00",
						latitude: 45.5,
						longitude: -122.6,
						altitude: 80,
						speedMps: 2.8,
						courseDegrees: 180,
						horizontalAccuracyMeters: 5,
					},
				],
				timeSeries: {
					heartRate: [{ timestamp: "2026-03-17T06:30:00", value: 136 }],
					speed: [{ timestamp: "2026-03-17T06:30:00", value: 2.8 }],
					power: [{ timestamp: "2026-03-17T06:30:00", value: 240 }],
					cadence: [{ timestamp: "2026-03-17T06:30:00", value: 168 }],
					strideLength: [{ timestamp: "2026-03-17T06:30:00", value: 1.05 }],
					groundContactTime: [{ timestamp: "2026-03-17T06:30:00", value: 245 }],
					verticalOscillation: [{ timestamp: "2026-03-17T06:30:00", value: 8.5 }],
					altitude: [{ timestamp: "2026-03-17T06:30:00", value: 80 }],
				},
			},
		],
		hearing: {
			headphoneAudioLevel: 64.5,
		},
	};

	const parsedDay = parseJSON(JSON.stringify(completeDay));
	assert.ok(parsedDay);
	const { canonicalMetrics, ...legacyShape } = parsedDay;
	assert.deepEqual(legacyShape, completeDay);
	assert.equal(canonicalMetrics.steps, 14321);
	assert.equal(canonicalMetrics.sleep_total_hours, 8);
});

test("JSON parser accepts Health.md schema v1 metadata and units map", async () => {
	const { parseJSON } = await loadParsers();
	const day = parseJSON(JSON.stringify({
		schema: "healthmd.health_data",
		schema_version: 1,
		type: "health-data",
		date: "2026-06-14",
		unit_system: "metric",
		units: {
			steps: "count",
			walking_running_km: "km",
		},
		activity: {
			steps: 12000,
			walkingRunningDistance: 9500,
			walkingRunningDistanceKm: 9.5,
			walkingRunningDistanceMi: 5.9,
			activeCalories: 500,
			exerciseMinutes: 45,
		},
	}));

	assert.equal(day.schema, "healthmd.health_data");
	assert.equal(day.schemaVersion, 1);
	assert.equal(day.unitSystem, "metric");
	assert.deepEqual(day.units, {
		steps: "count",
		walking_running_km: "km",
	});
	assert.equal(day.activity.walkingRunningDistanceKm, 9.5);
});

test("JSON parser reads Health.md mindfulness State of Mind entries", async () => {
	const { parseJSON } = await loadParsers();
	const day = parseJSON(JSON.stringify({
		schema: "healthmd.health_data",
		schema_version: 2,
		type: "health-data",
		date: "2026-05-12",
		unit_system: "metric",
		mindfulness: {
			stateOfMindCount: 2,
			averageValence: 0.42,
			averageValencePercent: 71,
			dailyMoodCount: 1,
			momentaryEmotionCount: 1,
			emotionLabels: ["Calm", "Focused"],
			associations: ["Fitness", "Work"],
			stateOfMindEntries: [
				{
					timestamp: "08:30",
					kind: "Daily Mood",
					valence: 0.64,
					valencePercent: 82,
					valenceDescription: "Very Pleasant",
					labels: ["Calm"],
					associations: ["Fitness"],
				},
				{
					timestamp: "15:45",
					kind: "Momentary Emotion",
					valence: 0.2,
					labels: ["Focused"],
					associations: ["Work"],
				},
			],
		},
	}));

	assert.equal(day.mood?.entries.length, 2);
	assert.equal(day.mood?.entries[0].timestamp, "2026-05-12T08:30:00");
	assert.equal(day.mood?.entries[0].kind, "Daily Mood");
	assert.equal(day.mood?.entries[0].label, "Calm");
	assert.equal(Math.round((day.mood?.averageValence ?? 0) * 100) / 100, 0.42);
});

test("JSON parser preserves historical schema v2 flat medication fields", async () => {
	const { parseJSON } = await loadParsers();
	const day = parseJSON(JSON.stringify({
		schema: "healthmd.health_data",
		schema_version: 2,
		type: "health-data",
		date: "2026-06-18",
		medication_count: 1,
		active_medication_count: 1,
		medication_details: [{ name: "Aspirin", concept_identifier: "rx:1", is_archived: false }],
		medications: ["Aspirin"],
		medication_dose_count: 1,
		medication_taken_count: 1,
		medication_dose_events: [{ name: "Aspirin", status: "taken", id: "dose-1" }],
	}));
	assert.ok(day);
	assert.equal(day.medicationCount, 1);
	assert.equal(day.medicationDetails?.[0].conceptIdentifier, "rx:1");
	assert.equal(day.medicationDoseEvents?.[0].status, "taken");
});

test("schema detection classifies legacy, daily, roll-up, dictionary, and future versions", async () => {
	const {
		detectJsonSchema,
		detectCsvSchema,
		detectFrontmatterSchema,
		parseHealthMetricDataDictionaryDetails,
	} = await loadParsers();

	assert.deepEqual(detectJsonSchema(JSON.stringify({ type: "health-data", date: "2026-06-14" })), {
		kind: "legacy-health-day",
		version: 0,
		format: "json",
	});

	const future = detectJsonSchema(JSON.stringify({
		schema: "healthmd.health_data",
		schema_version: 99,
		type: "health-data",
		date: "2026-06-14",
	}));
	assert.equal(future.kind, "health-data");
	assert.equal(future.isFutureVersion, true);

	assert.equal(detectFrontmatterSchema({ schema: "healthmd.rollup_summary", schema_version: 1 }).kind, "rollup-summary");
	assert.equal(detectCsvSchema("Period,Period ID,Start Date\nweekly,2026-W24,2026-06-08").kind, "rollup-summary");

	const dictionary = JSON.stringify([
		{
			key: "mySteps",
			canonicalKey: "steps",
			displayName: "Steps",
			category: "Activity",
			metricId: "step_count",
			metricType: "quantity",
			unit: "count",
			dailyAggregation: "sum",
			healthKitAggregation: "cumulativeSum",
			rollup: { primary: "sum" },
			schemaVersion: 1,
		},
	]);
	assert.equal(detectJsonSchema(dictionary).kind, "data-dictionary");
	assert.deepEqual(parseHealthMetricDataDictionaryDetails(dictionary), {
		entries: [{
			key: "mySteps",
			canonicalKey: "steps",
			displayName: "Steps",
			category: "Activity",
			metricId: "step_count",
			metricType: "quantity",
			unit: "count",
			dailyAggregation: "sum",
			healthKitAggregation: "cumulativeSum",
			rollup: { primary: "sum" },
			schemaVersion: 1,
		}],
		aliases: { mySteps: "steps" },
		unitsByCanonicalKey: { steps: "count" },
		dailyAggregationByCanonicalKey: { steps: "sum" },
		healthKitAggregationByCanonicalKey: { steps: "cumulativeSum" },
		rollupByCanonicalKey: { steps: { primary: "sum" } },
		schemaVersion: 1,
	});
});

test("JSON parser ignores Health.md roll-up summaries", async () => {
	const { parseJSON } = await loadParsers();
	assert.equal(parseJSON(JSON.stringify({
		schema: "healthmd.rollup_summary",
		schema_version: 1,
		type: "health_rollup",
		period_id: "2026-W24",
	})), null);
});

test("CSV parser accepts current iOS/Android aliases and granular samples", async () => {
	const { parseCSV } = await loadParsers();
	const csv = `Date,Category,Metric,Value,Unit,Timestamp
2026-03-15,Sleep,Total Duration,27900,seconds,
2026-03-15,Sleep,Deep Sleep,5400,seconds,
2026-03-15,Sleep,REM Sleep,8100,seconds,
2026-03-15,Sleep,Core Sleep,14400,seconds,
2026-03-15,Sleep,Awake Time,900,seconds,
2026-03-15,Sleep,Sleep Stage,deep (5400s),seconds,2026-03-14T22:00:00
2026-03-15,Sleep,Sleep Stage,light (14400s),seconds,2026-03-14T23:30:00
2026-03-15,Activity,Steps,12500,count,
2026-03-15,Activity,Active Calories,520,kcal,
2026-03-15,Activity,Basal Energy,1650,kcal,
2026-03-15,Activity,Exercise Minutes,45,minutes,
2026-03-15,Activity,Flights Climbed,8,count,
2026-03-15,Activity,Walking Running Distance,9500,meters,
2026-03-15,Activity,Cardio Fitness (VO2 Max),42.5,mL/kg/min,
2026-03-15,Heart,Resting Heart Rate,58,bpm,
2026-03-15,Heart,Average Heart Rate,72,bpm,
2026-03-15,Heart,Min Heart Rate,52,bpm,
2026-03-15,Heart,Max Heart Rate,155,bpm,
2026-03-15,Heart,HRV,42,ms,
2026-03-15,Heart,Heart Rate Sample,55,bpm,2026-03-15T06:00:00
2026-03-15,Heart,HRV Sample,45,ms,2026-03-15T06:00:00
2026-03-15,Vitals,Respiratory Rate Avg,15,breaths/min,
2026-03-15,Vitals,Respiratory Rate Min,12,breaths/min,
2026-03-15,Vitals,Respiratory Rate Max,18,breaths/min,
2026-03-15,Vitals,Blood Oxygen Avg,97,percent,
2026-03-15,Vitals,Blood Oxygen Min,94,percent,
2026-03-15,Vitals,Blood Oxygen Max,99,percent,
2026-03-15,Vitals,Blood Oxygen Sample,0.96,percent,2026-03-15T06:00:00
2026-03-15,Vitals,Respiratory Rate Sample,14,breaths/min,2026-03-15T06:00:00
2026-03-15,Mobility,Walking Speed,1.4,m/s,
2026-03-15,Mobility,Walking Asymmetry Percentage,1.2,percent,
2026-03-15,Mobility,Walking Step Length,0.75,m,
2026-03-15,Mobility,Walking Double Support Percentage,22.5,percent,
2026-03-15,Hearing,Headphone Audio,64.5,dB,`;

	const [day] = parseCSV(csv);

	assert.equal(day.activity?.steps, 12500);
	assert.equal(day.activity?.walkingRunningDistanceKm, 9.5);
	assert.equal(day.activity?.vo2Max, 42.5);
	assert.equal(day.activity?.basalEnergyBurned, 1650);
	assert.equal(day.heart?.heartRateMin, 52);
	assert.equal(day.heart?.heartRateMax, 155);
	assert.equal(day.heart?.heartRateSamples.length, 1);
	assert.equal(day.heart?.hrvSamples?.length, 1);
	assert.equal(day.sleep?.sleepStages.length, 2);
	assert.equal(day.sleep?.sleepStages[1].stage, "core");
	assert.equal(day.vitals?.respiratoryRate, 15);
	assert.equal(day.vitals?.respiratoryRateAvg, 15);
	assert.equal(day.vitals?.respiratoryRateMin, 12);
	assert.equal(day.vitals?.respiratoryRateMax, 18);
	assert.equal(day.vitals?.bloodOxygenAvg, 97);
	assert.equal(day.vitals?.bloodOxygenMin, 94);
	assert.equal(day.vitals?.bloodOxygenMax, 99);
	assert.equal(day.vitals?.bloodOxygenSamples?.[0]?.value, 96);
	assert.equal(day.mobility?.walkingSpeed, 1.4);
	assert.equal(day.mobility?.walkingAsymmetryPercentage, 1.2);
	assert.equal(day.mobility?.walkingStepLength, 0.75);
	assert.equal(day.mobility?.walkingDoubleSupportPercentage, 22.5);
	assert.equal(day.hearing?.headphoneAudioLevel, 64.5);
});

test("CSV parser reads mood/state-of-mind rows", async () => {
	const { parseCSV } = await loadParsers();
	const csv = `Date,Category,Metric,Value,Unit,Timestamp
2026-03-15,Mood,State of Mind Valence,0.6,score,2026-03-15T09:00:00
2026-03-15,Mood,Emotion Label,Calm,text,2026-03-15T09:00:00
2026-03-15,Mood,Association,Work,text,2026-03-15T09:00:00
2026-03-15,Mood,Daily Mood Score,4,score,
2026-03-15,Activity,Exercise Minutes,30,minutes,
2026-03-15,Sleep,Total Duration,28800,seconds,`;

	const [day] = parseCSV(csv);

	assert.equal(day.mood?.entries.length, 2);
	assert.equal(Math.round((day.mood?.averageValence ?? 0) * 100) / 100, 0.55);
	assert.equal(day.mood?.entries[0].label, "Calm");
	assert.deepEqual(day.mood?.entries[0].associations, ["Work"]);
	assert.equal(day.activity?.exerciseMinutes, 30);
	assert.equal(day.sleep?.totalDuration, 28800);
});

test("CSV parser reads Health.md app State of Mind export rows", async () => {
	const { parseCSV } = await loadParsers();
	const csv = `Date,Category,Metric,Value,Unit,Timestamp
2026-05-12,Mindfulness,State of Mind Entries,2,count,
2026-05-12,Mindfulness,Average Mood Valence,0.42,scale(-1 to 1),
2026-05-12,Mindfulness,Average Mood Percent,71,percent,
2026-05-12,Mindfulness,Daily Mood Count,1,count,
2026-05-12,Mindfulness,Momentary Emotion Count,1,count,
2026-05-12,State of Mind,Daily Mood at 08:30,0.64,valence,
2026-05-12,State of Mind,Daily Mood Labels at 08:30,"Calm; Grateful",labels,
2026-05-12,State of Mind,Daily Mood Associations at 08:30,Fitness,associations,
2026-05-12,State of Mind,Momentary Emotion at 15:45,0.20,valence,
2026-05-12,State of Mind,Momentary Emotion Labels at 15:45,Focused,labels,
2026-05-12,State of Mind,Momentary Emotion Associations at 15:45,Work,associations,`;

	const [day] = parseCSV(csv);

	assert.equal(day.mood?.entries.length, 2);
	assert.equal(day.mood?.entries[0].timestamp, "2026-05-12T08:30:00");
	assert.equal(day.mood?.entries[0].kind, "dailyMood");
	assert.equal(day.mood?.entries[0].label, "Calm");
	assert.deepEqual(day.mood?.entries[0].labels, ["Calm", "Grateful"]);
	assert.deepEqual(day.mood?.entries[0].associations, ["Fitness"]);
	assert.equal(day.mood?.entries[1].timestamp, "2026-05-12T15:45:00");
	assert.equal(Math.round((day.mood?.averageValence ?? 0) * 100) / 100, 0.42);
});

test("CSV parser preserves legacy plugin labels", async () => {
	const { parseCSV } = await loadParsers();
	const csv = `Date,Category,Metric,Value,Unit
2026-03-16,Activity,Steps,10000,count
2026-03-16,Activity,VO2 Max,41,mL/kg/min
2026-03-16,Activity,Basal Energy Burned,1500,kcal
2026-03-16,Heart,Heart Rate Min,50,bpm
2026-03-16,Heart,Heart Rate Max,150,bpm
2026-03-16,Vitals,Respiratory Rate,14,breaths/min
2026-03-16,Vitals,Blood Oxygen,98,percent`;

	const [day] = parseCSV(csv);

	assert.equal(day.activity?.vo2Max, 41);
	assert.equal(day.activity?.basalEnergyBurned, 1500);
	assert.equal(day.heart?.heartRateMin, 50);
	assert.equal(day.heart?.heartRateMax, 150);
	assert.equal(day.vitals?.respiratoryRateAvg, 14);
	assert.equal(day.vitals?.bloodOxygenAvg, 98);
});

test("CSV parser reads schema metadata rows and normalizes distance units", async () => {
	const { parseCSV } = await loadParsers();
	const csv = `Date,Category,Metric,Value,Unit,Timestamp
2026-06-14,Metadata,schema,healthmd.health_data,,
2026-06-14,Metadata,schema_version,1,,
2026-06-14,Metadata,unit_system,metric,,
2026-06-14,Activity,Walking Running Distance,6.21,mi,
2026-06-14,Activity,Steps,12345,count,`;

	const [day] = parseCSV(csv);
	assert.equal(day.schema, "healthmd.health_data");
	assert.equal(day.schemaVersion, 1);
	assert.equal(day.unitSystem, "metric");
	assert.equal(Math.round((day.activity?.walkingRunningDistanceKm ?? 0) * 100) / 100, 9.99);
	assert.equal(Math.round((day.activity?.walkingRunningDistance ?? 0) / 10) * 10, 9990);
});

test("CSV parser applies root metadata rows without creating blank-date days", async () => {
	const { parseCSV } = await loadParsers();
	const csv = `Date,Category,Metric,Value,Unit,Timestamp
,Metadata,schema,healthmd.health_data,,
,Metadata,schema_version,1,,
,Metadata,unit_system,metric,,
2026-06-14,Activity,Steps,12345,count,`;
	const days = parseCSV(csv);
	assert.equal(days.length, 1);
	assert.equal(days[0].date, "2026-06-14");
	assert.equal(days[0].schemaVersion, 1);
});

test("CSV parser ignores schema v1 roll-up summary CSV files", async () => {
	const { parseCSV } = await loadParsers();
	const csv = `Period,Period ID,Start Date,End Date,Days Expected,Days Counted,Coverage Percent,Category,Metric,Key,Canonical Key,Primary Value,Unit,Metric Days Counted,Rule,Statistic,Statistic Value,Notes
weekly,2026-W24,2026-06-08,2026-06-14,7,7,100,Activity,Steps,steps,steps,70000,count,7,sum,primary,70000,`;
	assert.deepEqual(parseCSV(csv), []);
});

test("Markdown parser reads Android/iOS Bases frontmatter aliases", async () => {
	const { parseMarkdown } = await loadParsers();
	const markdown = `---
date: 2026-03-15
type: health-data
sleep_total_hours: 7.75
sleep_bedtime: 16:00
sleep_wake: 00:00
sleep_deep_hours: 1.50
sleep_rem_hours: 2.25
sleep_core_hours: 4.00
sleep_awake_hours: 0.25
steps: 12500
active_calories: 520
basal_calories: 1650
exercise_minutes: 45
flights_climbed: 8
walking_running_km: 9.50
resting_heart_rate: 58
average_heart_rate: 72
heart_rate_min: 52
heart_rate_max: 155
hrv_ms: 42.0
respiratory_rate: 15.0
respiratory_rate_avg: 15.0
respiratory_rate_min: 12.0
respiratory_rate_max: 18.0
blood_oxygen: 97
blood_oxygen_avg: 97
blood_oxygen_min: 94
blood_oxygen_max: 99
walking_speed: 1.40
step_length_cm: 75.0
double_support_percent: 22.5
walking_asymmetry_percent: 1.2
vo2_max: 42.5
headphone_audio_db: 64.5
workouts: [running]
---
`;

	const day = parseMarkdown(markdown);

	assert.ok(day);
	assert.equal(day.activity?.steps, 12500);
	assert.equal(day.activity?.walkingRunningDistanceKm, 9.5);
	assert.equal(day.activity?.activeCalories, 520);
	assert.equal(day.activity?.exerciseMinutes, 45);
	assert.equal(day.activity?.vo2Max, 42.5);
	assert.equal(day.activity?.basalEnergyBurned, 1650);
	assert.equal(day.activity?.flightsClimbed, 8);
	assert.equal(day.heart?.averageHeartRate, 72);
	assert.equal(day.heart?.heartRateMin, 52);
	assert.equal(day.heart?.heartRateMax, 155);
	assert.equal(day.heart?.hrv, 42);
	assert.equal(day.sleep?.totalDuration, 27900);
	assert.equal(day.sleep?.deepSleep, 5400);
	assert.equal(day.sleep?.remSleep, 8100);
	assert.equal(day.sleep?.coreSleep, 14400);
	assert.equal(day.sleep?.awakeTime, 900);
	assert.equal(day.sleep?.bedtime, "16:00");
	assert.equal(day.sleep?.wakeTime, "00:00");
	assert.equal(day.vitals?.respiratoryRate, 15);
	assert.equal(day.vitals?.respiratoryRateAvg, 15);
	assert.equal(day.vitals?.respiratoryRateMin, 12);
	assert.equal(day.vitals?.respiratoryRateMax, 18);
	assert.equal(day.vitals?.bloodOxygenAvg, 97);
	assert.equal(day.vitals?.bloodOxygenMin, 94);
	assert.equal(day.vitals?.bloodOxygenMax, 99);
	assert.equal(day.mobility?.walkingSpeed, 1.4);
	assert.equal(day.mobility?.walkingStepLength, 0.75);
	assert.equal(day.mobility?.walkingDoubleSupportPercentage, 22.5);
	assert.equal(day.mobility?.walkingAsymmetryPercentage, 1.2);
	assert.equal(day.hearing?.headphoneAudioLevel, 64.5);
});

test("Markdown parser reads comma decimal frontmatter values", async () => {
	const { parseMarkdown } = await loadParsers();
	const markdown = `---
date: 2026-06-29
type: health-data
sleep_total_hours: 7,23
hrv_ms: 11,8
walking_running_km: 2,18
respiratory_rate: 16,4
walking_speed: 0,68
steps: 1,993
---
`;

	const day = parseMarkdown(markdown);

	assert.ok(day);
	assert.equal(day.sleep?.totalDuration, 26028);
	assert.equal(day.heart?.hrv, 11.8);
	assert.equal(day.activity?.walkingRunningDistanceKm, 2.18);
	assert.equal(day.activity?.walkingRunningDistance, 2180);
	assert.equal(day.activity?.steps, 1993);
	assert.equal(day.vitals?.respiratoryRate, 16.4);
	assert.equal(day.mobility?.walkingSpeed, 0.68);
});

test("Markdown parser reads mood/state-of-mind frontmatter", async () => {
	const { parseMarkdown } = await loadParsers();
	const markdown = `---
date: 2026-03-15
type: health-data
mood_valence: -0.4
mood_label: Stressed
mood_kind: dailyMood
mood_associations: [Work, Health]
sleep_total_hours: 7
---
`;

	const day = parseMarkdown(markdown);

	assert.ok(day);
	assert.equal(day.mood?.entries.length, 1);
	assert.equal(day.mood?.averageValence, -0.4);
	assert.equal(day.mood?.primaryLabel, "Stressed");
	assert.deepEqual(day.mood?.entries[0].associations, ["Work", "Health"]);
	assert.equal(day.sleep?.totalDuration, 25200);
});

test("Markdown parser treats Health.md mood count fields as aggregates", async () => {
	const { parseMarkdown } = await loadParsers();
	const markdown = `---
date: 2026-05-12
type: health-data
mood_entries: 2
average_mood_valence: 0.42
average_mood_percent: 71
daily_mood_count: 1
daily_mood_percent: 82
momentary_emotion_count: 1
mood_labels: [calm, grateful]
mood_associations: [fitness, work]
---
`;

	const day = parseMarkdown(markdown);

	assert.ok(day);
	assert.equal(day.mood?.entries.length, 1);
	assert.equal(day.mood?.averageValence, 0.42);
	assert.equal(day.mood?.entries[0].timestamp, "2026-05-12T12:00:00");
	assert.deepEqual(day.mood?.entries[0].labels, ["calm", "grateful"]);
	assert.deepEqual(day.mood?.entries[0].associations, ["fitness", "work"]);
});

test("Markdown parser reads schema v1 metadata, units map, and data dictionary aliases", async () => {
	const { parseMarkdown } = await loadParsers();
	const markdown = `---
schema: healthmd.health_data
schema_version: 1
date: 2026-06-14
type: health-data
mySteps: 12345
myWalkingMiles: 6.21
units:
  mySteps: count
  myWalkingMiles: mi
---
`;

	const day = parseMarkdown(markdown, undefined, {
		mySteps: "steps",
		myWalkingMiles: "walking_running_mi",
	});

	assert.ok(day);
	assert.equal(day.schema, "healthmd.health_data");
	assert.equal(day.schemaVersion, 1);
	assert.equal(day.unitSystem, "metric");
	assert.equal(day.units.steps, "count");
	assert.equal(day.units.walking_running_mi, "mi");
	assert.equal(day.activity?.steps, 12345);
	assert.equal(Math.round((day.activity?.walkingRunningDistanceKm ?? 0) * 100) / 100, 9.99);
});

test("Markdown parser reads Health.md schema v2 medication frontmatter", async () => {
	const { parseMarkdown } = await loadParsers();
	const markdown = `---
schema: healthmd.health_data
schema_version: 2
date: 2026-06-18
type: health-data
medication_count: 2
active_medication_count: 1
archived_medication_count: 1
medication_dose_count: 3
medication_taken_count: 2
medication_skipped_count: 1
medications: [Atorvastatin, Vitamin D]
medication_details:
  - name: atorvastatin
    concept_identifier: rx-123
    display_name: Atorvastatin
    general_form: tablet
    is_archived: false
    has_schedule: true
    nickname: Statin
    rxnorm_codes: [83367]
  - name: vitamin-d
    concept_identifier: rx-456
    display_name: Vitamin D
    general_form: capsule
    is_archived: true
    has_schedule: false
medication_dose_events: '[{"name":"Atorvastatin","status":"taken","status_display":"Taken","id":"dose-1","medication_concept_identifier":"rx-123","scheduled_date":"2026-06-18T08:00:00","dose_quantity":1,"unit":"tablet","schedule_type":"daily"},{"name":"Vitamin D","status":"skipped","id":"dose-2","medication_concept_identifier":"rx-456","scheduled_date":"2026-06-18T09:00:00","scheduled_dose_quantity":1,"unit":"capsule","schedule_type":"daily"}]'
---
`;

	const day = parseMarkdown(markdown);

	assert.ok(day);
	assert.equal(day.schemaVersion, 2);
	assert.equal(day.medicationCount, 2);
	assert.equal(day.activeMedicationCount, 1);
	assert.equal(day.archivedMedicationCount, 1);
	assert.equal(day.medicationDoseCount, 3);
	assert.equal(day.medicationTakenCount, 2);
	assert.equal(day.medicationSkippedCount, 1);
	assert.deepEqual(day.medications, ["Atorvastatin", "Vitamin D"]);
	assert.equal(day.medicationDetails?.length, 2);
	assert.equal(day.medicationDetails?.[0].displayName, "Atorvastatin");
	assert.equal(day.medicationDetails?.[0].conceptIdentifier, "rx-123");
	assert.equal(day.medicationDetails?.[0].isArchived, false);
	assert.equal(day.medicationDetails?.[1].isArchived, true);
	assert.equal(day.medicationDoseEvents?.length, 2);
	assert.equal(day.medicationDoseEvents?.[0].status, "taken");
	assert.equal(day.medicationDoseEvents?.[0].doseQuantity, 1);
	assert.equal(day.medicationDoseEvents?.[1].status, "skipped");
	assert.equal(day.medicationDoseEvents?.[1].scheduledDoseQuantity, 1);
});

test("Markdown parser falls back to medications list and stringified medication YAML", async () => {
	const { parseMarkdown } = await loadParsers();
	const legacy = parseMarkdown(`---
date: 2026-06-19
type: health-data
medication_count: 2
medications: [Aspirin, Metformin]
---
`);
	assert.ok(legacy);
	assert.equal(legacy.medicationCount, 2);
	assert.deepEqual(legacy.medications, ["Aspirin", "Metformin"]);
	assert.equal(legacy.medicationDetails?.length, 2);
	assert.equal(legacy.medicationDetails?.[0].displayName, "Aspirin");

	const stringified = parseMarkdown(`---
date: 2026-06-20
type: health-data
---
`, {
		medication_details: "- name: Lisinopril\n  display_name: Lisinopril\n  is_archived: false\n  has_schedule: true",
		medication_dose_events: "- name: Lisinopril\n  status: completed\n  scheduled_date: 2026-06-20T07:30:00\n  dose_quantity: 5\n  unit: mg\n  schedule_type: daily",
	});
	assert.ok(stringified);
	assert.equal(stringified.medicationCount, 1);
	assert.equal(stringified.activeMedicationCount, 1);
	assert.equal(stringified.medicationTakenCount, 1);
	assert.equal(stringified.medicationDoseEvents?.[0].statusDisplay, "Taken");
	assert.equal(stringified.medicationDoseEvents?.[0].doseQuantity, 5);

	const zeroCounts = parseMarkdown(`---
date: 2026-06-21
type: health-data
medication_count: 0
active_medication_count: 0
archived_medication_count: 0
medication_dose_count: 0
medication_taken_count: 0
medication_skipped_count: 0
---
`);
	assert.ok(zeroCounts);
	assert.equal(zeroCounts.medicationCount, 0);
	assert.equal(zeroCounts.medicationDoseCount, 0);
});

test("Markdown parser treats structured canonical units as authoritative over imperial prose", async () => {
	const { parseMarkdown } = await loadParsers();
	const markdown = `---
schema: healthmd.health_data
schema_version: 1
date: 2026-06-15
type: health-data
walking_running_km: 10
units:
  walking_running_km: km
---
You walked 6.21 mi today.
`;
	const day = parseMarkdown(markdown);
	assert.ok(day);
	assert.equal(day.activity?.walkingRunningDistanceKm, 10);
});

test("Markdown parser ignores Health.md roll-up summary files", async () => {
	const { parseMarkdown } = await loadParsers();
	const markdown = `---
schema: healthmd.rollup_summary
schema_version: 1
type: health_rollup
rollup_period: weekly
period_id: 2026-W24
start_date: 2026-06-08
end_date: 2026-06-14
rollup_metrics:
  steps:
    value: "70000"
---
# Weekly Health Summary — 2026-W24
`;
	assert.equal(parseMarkdown(markdown), null);
});

test("Markdown parser reads detailed Health.md workout notes", async () => {
	const { parseMarkdown } = await loadParsers();
	const markdown = await readFile(path.join(process.cwd(), "tests/fixtures/detailed-workout.md"), "utf8");

	const day = parseMarkdown(markdown);

	assert.ok(day);
	assert.equal(day.date, "2026-03-27");
	assert.equal(day.workouts?.length, 1);
	const workout = day.workouts?.[0];
	assert.ok(workout);
	assert.equal(workout.type, "cycling");
	assert.equal(workout.activityType, "Cycling");
	assert.equal(workout.sport, "cycling");
	assert.equal(workout.duration, 300);
	assert.equal(workout.durationFormatted, "5:00");
	assert.equal(workout.startTimeISO, "2026-03-27T10:30:00Z");
	assert.equal(workout.endTimeISO, "2026-03-27T10:35:00Z");
	assert.equal(workout.distanceMeters, 1000);
	assert.equal(workout.distanceKm, 1);
	assert.equal(workout.distanceMi, 0.62);
	assert.equal(workout.distanceFormatted, "1.00 km");
	assert.equal(workout.avgSpeedFormatted, "12.0 km/h");
	assert.equal(workout.speedKmh, 12);
	assert.equal(workout.speedMph, 7.5);
	assert.equal(workout.calories, 50);
	assert.equal(workout.avgHeartRate, 150);
	assert.equal(workout.maxHeartRate, 200);
	assert.equal(workout.minHeartRate, 100);
	assert.equal(workout.avgRunningCadence, 178);
	assert.equal(workout.avgCyclingCadence, 84);
	assert.equal(workout.avgPower, 120);
	assert.equal(workout.maxPower, 140);
	assert.equal(workout.elevationGainMeters, 12);
	assert.equal(workout.elevationLossMeters, 5);
	assert.equal(workout.routePointCount, 425);
	assert.equal(workout.routeFile, "2026-03-27-cycling.route.json");
	assert.equal(workout.route, undefined);
	assert.equal(workout.heartRateZones?.length, 5);
	assert.deepEqual(workout.heartRateZones?.[0], {
		index: 1,
		key: "zone1",
		label: "Recovery",
		range: "100-119",
		seconds: 60,
		durationFormatted: "1:00",
	});
	assert.equal(workout.laps?.length, 2);
	assert.equal(workout.laps?.[0].duration, 150);
	assert.equal(workout.laps?.[0].distance, 500);
	assert.equal(workout.laps?.[0].paceFormatted, "5:00 /km");
	assert.equal(workout.laps?.[0].avgHeartRate, 145);
	assert.equal(workout.laps?.[0].maxHeartRate, 180);
	assert.equal(workout.laps?.[0].avgPower, 110);
	assert.equal(workout.laps?.[0].avgCadence, 82);
	assert.equal(workout.laps?.[0].cadenceUnit, "rpm");
	assert.equal(workout.splits?.length, 1);
	assert.equal(workout.splits?.[0].speedFormatted, "12.0 km/h");
	assert.equal(workout.splits?.[0].distance, 1000);
});

test("JSON parser preserves workout route coordinates for the workout map", async () => {
	const { parseJSON } = await loadParsers();
	const json = JSON.stringify({
		schema: "healthmd.health_data",
		schema_version: 7,
		type: "health-data",
		date: "2026-08-27",
		unit_system: "metric",
		workouts: [
			{
				type: "walking",
				duration: 1800,
				distanceMeters: 1500,
				startTimeISO: "2026-08-27T17:00:00Z",
				route: [
					{ timestamp: "2026-08-27T17:00:00Z", latitude: 21.3069, longitude: -157.8583, speedMps: 1.4 },
					{ timestamp: "2026-08-27T17:00:05Z", latitude: 21.3071, longitude: -157.8581, speedMps: 1.5 },
				],
			},
		],
	});

	const day = parseJSON(json);
	assert.ok(day);
	const workout = day.workouts?.[0];
	assert.ok(workout);
	assert.equal(workout.route?.length, 2);
	assert.equal(workout.route?.[0].latitude, 21.3069);
	assert.equal(workout.route?.[1].longitude, -157.8581);
	assert.equal(workout.route?.[1].speedMps, 1.5);
});

test("route sidecar parser accepts wrapped envelopes and bare arrays", async () => {
	const { parseRouteSidecar } = await loadParsers();

	const envelope = JSON.stringify({
		schema: "healthmd.workout_route",
		schema_version: 1,
		point_count: 3,
		route: [
			{ timestamp: "2026-08-27T17:00:00Z", latitude: 21.3069, longitude: -157.8583, altitude: 12, speedMps: 1.4 },
			{ timestamp: "2026-08-27T17:00:05Z", latitude: 21.3071, longitude: -157.8581 },
			{ latitude: "not-a-number", longitude: -157.858 },
		],
	});
	const wrapped = parseRouteSidecar(envelope);
	assert.ok(wrapped);
	assert.equal(wrapped.length, 2);
	assert.equal(wrapped[0].latitude, 21.3069);
	assert.equal(wrapped[0].altitude, 12);
	assert.equal(wrapped[1].speedMps, undefined);

	const bare = parseRouteSidecar(JSON.stringify([
			{ timestamp: "2026-08-27T18:00:00Z", latitude: 10, longitude: 20 },
			{ timestamp: "2026-08-27T18:00:05Z", latitude: 10.001, longitude: 20.001 },
	]));
	assert.ok(bare);
	assert.equal(bare.length, 2);

	assert.equal(parseRouteSidecar("{not json"), null);
	assert.equal(parseRouteSidecar(JSON.stringify({ schema: "healthmd.workout_route" })), null);
	assert.equal(parseRouteSidecar(JSON.stringify([{ latitude: 1 }])), null);
});

test("Markdown parser reads legacy simple individual workout notes", async () => {
	const { parseMarkdown } = await loadParsers();
	const markdown = `---
date: 2026-03-28
time: "06:05"
datetime: 2026-03-28T06:05:00Z
type: workouts
metric: workouts
value: "Running"
workout_type: Running
duration_minutes: 30
calories: 310
distance_meters: 5000
avg_heart_rate: 142
max_heart_rate: 172
min_heart_rate: 105
avg_running_cadence: 168
avg_power_w: 240
max_power_w: 410
---
`;

	const day = parseMarkdown(markdown);

	assert.ok(day);
	const workout = day.workouts?.[0];
	assert.ok(workout);
	assert.equal(workout.type, "Running");
	assert.equal(workout.duration, 1800);
	assert.equal(workout.distanceMeters, 5000);
	assert.equal(workout.distanceFormatted, "5.00 km");
	assert.equal(workout.avgHeartRate, 142);
	assert.equal(workout.avgRunningCadence, 168);
	assert.equal(workout.avgPower, 240);
});

test("Markdown parser reads granular Health.md tables and derives aggregates", async () => {
	const { parseMarkdown } = await loadParsers();
	const markdown = `# Health Data — 2026-03-16

## Sleep

| Start | End | Stage |
|-------|-----|-------|
| 22:00 | 23:00 | light |
| 23:00 | 00:30 | deep |

## Heart

| Time | BPM |
|------|-----|
| 06:00 | 55 |
| 06:05 | 60 |

<details>
<summary>HRV Samples (1 readings)</summary>

| Time | ms |
|------|----|
| 06:00 | 45.5 |

</details>

## Vitals

| Time | SpO2 (%) |
|------|----------|
| 06:00 | 0.96 |
| 06:05 | 97% |

| Time | Respiratory Rate |
|------|------------------|
| 06:00 | 14.0 |
| 06:05 | 16.0 |
`;

	const day = parseMarkdown(markdown);

	assert.ok(day);
	assert.equal(day.date, "2026-03-16");
	assert.equal(day.sleep?.sleepStages.length, 2);
	assert.equal(day.sleep?.sleepStages[0].stage, "core");
	assert.equal(day.sleep?.sleepStages[1].endDate, "2026-03-17T00:30:00");
	assert.equal(day.sleep?.totalDuration, 9000);
	assert.equal(day.heart?.heartRateSamples.length, 2);
	assert.equal(day.heart?.averageHeartRate, 57.5);
	assert.equal(day.heart?.heartRateMin, 55);
	assert.equal(day.heart?.heartRateMax, 60);
	assert.equal(day.heart?.hrvSamples?.[0].value, 45.5);
	assert.equal(day.vitals?.bloodOxygenSamples?.[0].value, 96);
	assert.equal(day.vitals?.bloodOxygenSamples?.[1].value, 97);
	assert.equal(day.vitals?.bloodOxygenAvg, 96.5);
	assert.equal(day.vitals?.respiratoryRateSamples?.length, 2);
	assert.equal(day.vitals?.respiratoryRateAvg, 15);
});

test("native Apple v10 WHOOP v2 fixtures retain cycle steps in every format", async () => {
	const { parseJSON, parseCSV, parseMarkdown, detectJsonSchema, detectCsvSchema } = await loadParsers();
	const content = await Promise.all(["provider-day.json", "provider-day.csv", "provider-day-bases.md", "provider-day.md"]
		.map((name) => readFile(path.join(process.cwd(), "tests/fixtures/schema-v10", name), "utf8")));
	const days = [parseJSON(content[0]), parseCSV(content[1])[0], parseMarkdown(content[2]), parseMarkdown(content[3])];
	for (const day of days) {
		assert.equal(day.whoop.cycles[0].step_count, 8234);
		assert.equal(day.activity.steps, 1);
	}
	for (const schema of [detectJsonSchema(content[0]), detectCsvSchema(content[1])]) {
		assert.equal(schema.version, 10);
		assert.equal(schema.isFutureVersion, false);
	}
});

test("native range v10 fixtures require daily v10 provenance and retain rules v8", async () => {
	const { parseRollupJSON, parseRollupCSV, parseRollupMarkdown } = await loadParsers();
	const contents = await Promise.all(["range-v10.json", "range-v10.csv", "range-v10.md", "range-v10-bases.md"]
		.map((name) => readFile(path.join(process.cwd(), "tests/fixtures/rollup-summary-v10", name), "utf8")));
	const parsed = [parseRollupJSON(contents[0]), parseRollupCSV(contents[1]),
		parseRollupMarkdown(contents[2]), parseRollupMarkdown(contents[3])];
	for (const rollup of parsed) {
		assert.ok(rollup);
		assert.equal(rollup.schemaVersion, 10);
		assert.equal(rollup.sourceSchemaVersion, 10);
		assert.equal(rollup.rollupRulesVersion, 8);
		assert.equal(rollup.calendarTimezone, "UTC");
	}
	const wrong = JSON.parse(contents[0]); wrong.source_schema_version = 8;
	assert.equal(parseRollupJSON(JSON.stringify(wrong)), null);
});

test("daily schema v13 parses like v8 in every format and keeps workout effort scores", async () => {
	const { parseJSON, parseCSV, parseMarkdown, detectJsonSchema } = await loadParsers();
	const json = JSON.parse(await readV8Fixture("provider-day.json"));
	const day = parseJSON(JSON.stringify({ ...json, schema_version: 13, workouts: [
		{ type: "Running", startTime: "2026-03-15T08:00:00Z", duration: 1800, effortScore: 7, estimatedEffortScore: 6.5 },
		{ type: "Walking", startTime: "2026-03-15T12:00:00Z", duration: 600 },
	] }));
	assert.equal(day.schemaVersion, 13);
	assert.equal(day.activity?.steps, 1);
	assert.equal(day.workouts[0].effortScore, 7);
	assert.equal(day.workouts[0].estimatedEffortScore, 6.5);
	assert.equal(day.workouts[1].effortScore, undefined);

	const csv = (await readV8Fixture("provider-day.csv")).replace("Metadata,schema_version,8", "Metadata,schema_version,13").trimEnd() + "\n" + [
		"2026-03-15,Workouts,Workout Activity Type,Running,,2026-03-15T08:00:00Z",
		"2026-03-15,Workouts,Running Effort Score,7,score,",
		"2026-03-15,Workouts,Running Estimated Effort,6.5,score,",
	].join("\n") + "\n";
	const [csvDay] = parseCSV(csv);
	assert.equal(csvDay.schemaVersion, 13);
	assert.equal(csvDay.workouts.at(-1).effortScore, 7);
	assert.equal(csvDay.workouts.at(-1).estimatedEffortScore, 6.5);

	const markdown = (await readV8Fixture("provider-day.md")).replace("schema_version: 8", "schema_version: 13");
	assert.equal(parseMarkdown(markdown).schemaVersion, 13);
	assert.equal(parseMarkdown(markdown).activity?.steps, 1);

	const future = (version) => detectJsonSchema({ schema: "healthmd.health_data", schema_version: version }).isFutureVersion;
	assert.deepEqual([8, 9, 10, 11, 12, 13, 14].map(future), [false, true, false, false, true, false, true]);
});

test("frozen daily schema v8 provider fixtures remain accepted in every format", async () => {
	const {
		parseJSON,
		parseCSV,
		parseMarkdown,
		detectJsonSchema,
		detectCsvSchema,
		SUPPORTED_HEALTHMD_SCHEMA_VERSION,
	} = await loadParsers();
	const [jsonContent, csvContent, basesContent, markdownContent] = await Promise.all([
		readV8Fixture("provider-day.json"),
		readV8Fixture("provider-day.csv"),
		readV8Fixture("provider-day-bases.md"),
		readV8Fixture("provider-day.md"),
	]);
	const fixtureHashes = [
		["provider-day.json", jsonContent, "067736bf621aa3620aa99f39442526d99752f6da25325a72939937c8fc96bb41"],
		["provider-day.csv", csvContent, "4de16a7b0d40729ebe83fc2ca8ba3fd9fe8c35e045b9d84acde111547758abe9"],
		["provider-day-bases.md", basesContent, "da3e5520aa73c2a12623957354596505a241ed861a5a2b2b17049a30705da559"],
		["provider-day.md", markdownContent, "81ffc3ef864489c072172b9a7ce8e409174e116fda5fbfc46d36128e52496f91"],
	];
	for (const [name, content, expectedHash] of fixtureHashes) {
		assert.equal(createHash("sha256").update(content).digest("hex"), expectedHash, `${name} byte identity`);
	}

	assert.equal(SUPPORTED_HEALTHMD_SCHEMA_VERSION, 13);
	assert.equal(detectJsonSchema({ schema: "healthmd.health_data", schema_version: 9 }).isFutureVersion, true);
	assert.deepEqual(
		[detectJsonSchema(jsonContent), detectCsvSchema(csvContent)].map(({ kind, version, isFutureVersion }) => ({ kind, version, isFutureVersion })),
		[
			{ kind: "health-data", version: 8, isFutureVersion: false },
			{ kind: "health-data", version: 8, isFutureVersion: false },
		]
	);

	const jsonDay = parseJSON(jsonContent);
	const [csvDay] = parseCSV(csvContent);
	const basesDay = parseMarkdown(basesContent);
	const markdownDay = parseMarkdown(markdownContent);
	for (const day of [jsonDay, csvDay, basesDay, markdownDay]) {
		assert.ok(day);
		assert.equal(day.schemaVersion, 8);
		assert.equal(day.date, "2026-03-15");
		assert.equal(day.activity?.steps, 1);
		assert.equal(day.timeContext?.calendarTimezone, "UTC");
		assert.equal(day.raw_capture_status, "not_requested");
		assert.equal(day.rawCapture?.status, "not_requested");
		assert.equal(day.rawCapture?.validationIssues, undefined);
	}
	assert.equal(Object.hasOwn(JSON.parse(jsonContent), "healthkit_record_archive"), false);
	assert.equal(jsonDay.providers?.whoop?.schema, "healthmd.provider.whoop_daily");
	assert.equal(jsonDay.providers?.whoop?.schema_version, 1);
	assert.equal(jsonDay.providers?.whoop?.recoveries?.[0]?.recovery_score_percent, 82);
});

test("schema v7 lossless JSON stays compact and normalizes current summaries", async () => {
	const { parseJSON, detectJsonSchema } = await loadParsers();
	const content = await readV7Fixture("lossless-day.json");
	const detected = detectJsonSchema(content);
	assert.equal(detected.kind, "health-data");
	assert.equal(detected.version, 7);
	assert.equal(detected.isFutureVersion, false);

	const day = parseJSON(content);
	assert.ok(day);
	assert.equal(day.schemaVersion, 7);
	assert.equal(day.timeContext?.calendarTimezone, "UTC");
	assert.equal(day.rawCapture?.status, "partial");
	assert.equal(day.rawCapture?.archiveSchema, "healthmd.healthkit_records");
	assert.equal(day.rawCapture?.archiveVersion, 1);
	assert.equal(day.rawCapture?.recordCount, 20);
	assert.equal(day.rawCapture?.externalRecordCount, 4);
	assert.equal(day.rawCapture?.queryFailureCount, 2);
	assert.equal(day.rawCapture?.warningCount, 2);
	assert.equal(day.rawCapture?.partialFailureCount, 2);
	assert.deepEqual(day.rawCapture?.queryStatusCounts, {
		success: 2,
		failure: 1,
		cancelled: 1,
		skipped: 1,
		unsupported: 1,
		other: 0,
	});
	assert.equal(day.rawCapture?.validationIssues, undefined);

	assert.equal(day.medicationCount, 2);
	assert.equal(day.medicationDetails?.length, 2);
	assert.deepEqual(day.medicationDetails?.[0].rxnormCodes, ["617314"]);
	assert.equal(day.medicationDoseEvents?.length, 2);
	assert.equal(day.medicationDoseEvents?.[0].status, "taken");
	assert.equal(day.medicationDoseEvents?.[0].name, "Thyroid");
	assert.equal(day.vitals?.bloodOxygenAvg, 97.5);
	assert.equal(day.vitals?.bloodOxygenMin, 94);
	assert.equal(day.vitals?.bloodOxygenSamples?.[0].value, 97);
	assert.equal(day.mobility?.walkingAsymmetryPercentage, 1.5);
	assert.equal(day.mobility?.walkingDoubleSupportPercentage, 27);
	assert.equal(day.activity?.vo2Max, 42.5);
	assert.equal(day.activity?.vo2MaxCarriedForward, true);
	assert.equal(day.canonicalMetrics?.weight_kg, 75);
	assert.equal(day.canonicalMetrics?.blood_pressure_systolic_avg, 121);
	assert.equal(day.canonicalMetrics?.blood_glucose_min, 82);
	assert.equal(day.canonicalMetrics?.running_power_w, 278);
	assert.equal(day.canonicalMetrics?.cycling_ftp_w, 260);
	assert.equal(day.canonicalMetrics?.vitamin_d_ug, 20);
	assert.equal(day.canonicalMetrics?.symptom_headache, 1);
	assert.equal(day.canonicalMetrics?.menstrual_flow, "medium");

	const cachedShape = JSON.stringify(day);
	assert.ok(!cachedShape.includes("healthkit_record_archive"));
	assert.ok(!cachedShape.includes("original_uuid"));
	assert.ok(!cachedShape.includes("partial_failures"));
});

test("schema v7 lossless CSV handles multiline canonical JSON without ingesting it", async () => {
	const { parseCSV, detectCsvSchema, parseHealthMetricDataDictionaryDetails } = await loadParsers();
	const content = await readV7Fixture("lossless-day.csv");
	const detected = detectCsvSchema(content);
	assert.equal(detected.kind, "health-data");
	assert.equal(detected.version, 7);
	assert.equal(detected.isFutureVersion, false);

	const days = parseCSV(content);
	assert.equal(days.length, 1);
	const day = days[0];
	assert.equal(day.schemaVersion, 7);
	assert.equal(day.activity?.steps, 12500);
	assert.equal(day.timeContext?.timestampTimezone, "UTC");
	assert.equal(day.rawCapture?.recordCount, 20);
	assert.equal(day.rawCapture?.externalRecordCount, 4);
	assert.equal(day.rawCapture?.queryFailureCount, 2);
	assert.equal(day.rawCapture?.warningCount, 2);
	assert.equal(day.rawCapture?.partialFailureCount, 2);
	assert.equal(day.workouts?.length, 3);
	assert.equal(day.workouts?.[0].type, "Running");
	assert.equal(day.workouts?.[0].laps?.[0].distance, 5000);
	assert.equal(day.medicationDetails?.length, 2);
	assert.deepEqual(day.medicationDetails?.[0].relatedCodings, [{
		system: "http://www.nlm.nih.gov/research/umls/rxnorm",
		code: "617314",
		version: "2026AA",
	}]);
	assert.equal(day.medicationDoseEvents?.length, 2);
	assert.deepEqual(day.medicationDoseEvents?.[0].metadata, { with_food: "false" });
	assert.deepEqual(day.medicationDoseEvents?.[1].metadata, { reason: "not available" });
	assert.equal(day.medicationDoseEvents?.[1].scheduledDate, undefined, "as-needed event start must not be fabricated as a schedule time");
	assert.equal(day.medicationDoseEvents?.[1].startDate, "2026-03-15T18:00:00Z");
	assert.equal(day.canonicalMetrics?.weight_kg, 75);
	assert.equal(day.canonicalMetrics?.vo2_max_age_seconds, 86400);
	assert.equal(day.canonicalMetrics?.vo2_max_carried_forward, true);
	assert.equal(day.canonicalMetrics?.blood_pressure_diastolic_max, 84);
	assert.equal(day.canonicalMetrics?.cycling_power_w, 215);
	assert.equal(day.canonicalMetrics?.vitamin_b12_ug, 2.4);
	assert.equal(day.canonicalMetrics?.magnesium_mg, 420);
	assert.equal(day.canonicalMetrics?.symptom_wheezing, 36);
	assert.equal(day.canonicalMetrics?.ovulation_test, "positive");
	assert.equal(day.canonicalMetrics?.sleep_deep_hours, 1.5);
	assert.equal(day.canonicalMetrics?.sleep_core_hours, 4);
	assert.equal(day.canonicalMetrics?.step_length_cm, 73);
	assert.equal(day.canonicalMetrics?.downhill_snow_km, 2.3);
	assert.equal(day.canonicalMetrics?.wheelchair_km, 1.25);
	assert.equal(day.units?.sleep_deep_hours, "hours");
	assert.equal(day.units?.step_length_cm, "cm");
	assert.equal(day.units?.downhill_snow_km, "km");
	assert.equal(day.units?.wheelchair_km, "km");
	assert.equal(day.units?.archive_manifest, undefined);
	assert.ok(!JSON.stringify(day).includes("original_uuid"));

	const dictionary = parseHealthMetricDataDictionaryDetails(JSON.stringify([
		{ schemaVersion: 7, category: "Mindfulness", displayName: "Average Mood Valence", key: "average_mood_percent", canonicalKey: "average_mood_percent", unit: "percent" },
		{ schemaVersion: 7, category: "Mindfulness", displayName: "Average Mood Valence", key: "average_mood_valence", canonicalKey: "average_mood_valence", unit: "" },
		{ schemaVersion: 7, category: "Sleep", displayName: "Deep Sleep", key: "sleep_deep_hours", canonicalKey: "sleep_deep_hours", unit: "hours" },
		{ schemaVersion: 7, category: "Mobility", displayName: "Walking Step Length", key: "step_length_cm", canonicalKey: "step_length_cm", unit: "cm" },
		{ schemaVersion: 7, category: "Activity", displayName: "Wheelchair Distance", key: "wheelchair_km", canonicalKey: "wheelchair_km", unit: "km" },
		{ schemaVersion: 7, category: "Activity", displayName: "Wheelchair Distance", key: "wheelchair_mi", canonicalKey: "wheelchair_mi", unit: "mi" },
	]));
	const [dictionaryDay] = parseCSV(content, dictionary);
	assert.equal(dictionaryDay.canonicalMetrics?.average_mood_valence, 0.13);
	assert.equal(dictionaryDay.canonicalMetrics?.average_mood_percent, 56);
	assert.equal(dictionaryDay.canonicalMetrics?.sleep_deep_hours, 1.5);
	assert.equal(dictionaryDay.canonicalMetrics?.step_length_cm, 73);
	assert.equal(dictionaryDay.canonicalMetrics?.wheelchair_km, 1.25);
	assert.equal(dictionaryDay.units?.sleep_deep_hours, "hours");
	assert.equal(dictionaryDay.units?.step_length_cm, "cm");
	assert.equal(dictionaryDay.units?.wheelchair_km, "km");
});

test("CSV preserves already-scaled low mobility percentages", async () => {
	const { parseCSV } = await loadParsers();
	const [day] = parseCSV(`Date,Category,Metric,Value,Unit,Timestamp
2026-07-16,Metadata,schema,healthmd.health_data,,
2026-07-16,Metadata,schema_version,7,,
2026-07-16,Mobility,Walking Speed,1.2,m/s,
2026-07-16,Mobility,Walking Asymmetry Percentage,0.5,percent,
2026-07-16,Mobility,Walking Double Support Percentage,1.0,percent,
2026-07-16,Vitals,Blood Oxygen Avg,1.0,percent,`);
	assert.equal(day.mobility?.walkingAsymmetryPercentage, 0.5);
	assert.equal(day.mobility?.walkingDoubleSupportPercentage, 1);
	assert.equal(day.vitals?.bloodOxygenAvg, 1);
});

test("JSON flags complete and partial capture statuses when the archive is absent", async () => {
	const { parseJSON } = await loadParsers();
	for (const status of ["complete", "partial"]) {
		const day = parseJSON(JSON.stringify({
			schema: "healthmd.health_data",
			schema_version: 8,
			type: "health-data",
			date: "2026-07-16",
			raw_capture_status: status,
		}));
		assert.equal(day?.rawCapture?.status, status);
		assert.ok(day?.rawCapture?.validationIssues?.some((issue) => issue.includes("no source-record archive")));
	}
});

test("complete capture status rejects non-success queries and partial failures", async () => {
	const { parseJSON, parseCSV } = await loadParsers();
	const archive = {
		schema: "healthmd.healthkit_records",
		schema_version: 1,
		capture_status: "complete",
		records: [],
		external_records: [],
		query_manifest: { results: [{ status: "unsupported" }] },
		integrity_warnings: [],
	};
	const jsonDay = parseJSON(JSON.stringify({
		schema: "healthmd.health_data",
		schema_version: 7,
		type: "health-data",
		date: "2026-07-16",
		raw_capture_status: "complete",
		healthkit_record_archive: archive,
		diagnostics: { partial_failures: [{ error_description: "incomplete" }] },
	}));
	assert.ok(jsonDay?.rawCapture?.validationIssues?.some((issue) => issue.includes("marked complete")));

	const manifestCell = `"${JSON.stringify(archive).replaceAll('"', '""')}"`;
	const [csvDay] = parseCSV(`Date,Category,Metric,Value,Unit,Timestamp
2026-07-16,Metadata,schema,healthmd.health_data,,
2026-07-16,Metadata,schema_version,7,,
2026-07-16,Raw HealthKit,Raw Capture Status,complete,status,
2026-07-16,Raw HealthKit,Archive Manifest,${manifestCell},json,
2026-07-16,Diagnostics,Partial Failure,"{}",json,`);
	assert.ok(csvDay.rawCapture?.validationIssues?.some((issue) => issue.includes("marked complete")));
});

test("schema v7 Markdown and Bases retain compact capture metadata", async () => {
	const { parseMarkdown } = await loadParsers();
	const [basesContent, markdownContent] = await Promise.all([
		readV7Fixture("lossless-day-bases.md"),
		readV7Fixture("lossless-day.md"),
	]);
	const bases = parseMarkdown(basesContent);
	const markdown = parseMarkdown(markdownContent);
	assert.ok(bases);
	assert.ok(markdown);

	for (const day of [bases, markdown]) {
		assert.equal(day.schemaVersion, 7);
		assert.equal(day.rawCapture?.status, "partial");
		assert.equal(day.rawCapture?.archiveSchema, "healthmd.healthkit_records");
		assert.equal(day.rawCapture?.archiveVersion, 1);
		assert.equal(day.rawCapture?.recordCount, 20);
		assert.equal(day.rawCapture?.queryFailureCount, 2);
		assert.equal(day.rawCapture?.warningCount, 2);
		assert.equal(day.timeContext?.calendarTimezone, "UTC");
		assert.equal(day.canonicalMetrics?.weight_kg, 75);
		assert.equal(day.canonicalMetrics?.blood_glucose_avg, 102);
		assert.equal(day.canonicalMetrics?.running_ground_contact_ms, 245);
		assert.equal(day.canonicalMetrics?.environmental_sound_db, 54.2);
		assert.equal(day.canonicalMetrics?.symptom_fatigue, 2);
		assert.equal(day.canonicalMetrics?.cervical_mucus, "egg_white");
	}
	assert.equal(bases.workouts?.length, 3);
	assert.equal(bases.workouts?.[0].laps?.[0].distance, 5000);
	assert.equal(bases.medicationDetails?.length, 2);
});

test("schema v7 roll-up formats preserve latest VO2 and every statistic", async () => {
	const {
		parseRollupJSON,
		parseRollupCSV,
		parseRollupMarkdown,
		detectCsvSchema,
	} = await loadParsers();
	const [jsonContent, csvContent, basesContent, markdownContent] = await Promise.all([
		readV7Fixture("weekly.json"),
		readV7Fixture("weekly.csv"),
		readV7Fixture("weekly-bases.md"),
		readV7Fixture("weekly.md"),
	]);
	const rollups = [
		parseRollupJSON(jsonContent),
		parseRollupCSV(csvContent),
		parseRollupMarkdown(basesContent),
		parseRollupMarkdown(markdownContent),
	];
	rollups.forEach((rollup) => assert.ok(rollup));

	assert.equal(rollups[0].schemaVersion, 7);
	assert.equal(rollups[1].schemaVersion, undefined);
	assert.equal(detectCsvSchema(csvContent).version, 0, "roll-up CSV is structurally valid but unversioned");
	assert.equal(rollups[2].schemaVersion, 7);
	assert.equal(rollups[3].schemaVersion, 7);
	for (const rollup of rollups) {
		assert.equal(rollup.periodId, "2026-W28");
		assert.equal(rollup.metrics?.vo2_max.primaryValue, 40.2);
		assert.equal(rollup.metrics?.vo2_max.statistics.maximum_daily_value, 42.1);
		assert.equal(rollup.metrics?.steps.primaryValue, 17500);
	}
	assert.deepEqual(rollups[0].sourceDates, ["2026-07-06", "2026-07-08", "2026-07-11"]);
	assert.equal(rollups[0].rollupRulesVersion, 7);
});

test("roll-up parsers dual-read canonical v9 ranges and historical v8 calendars", async () => {
	const {
		parseRollupJSON,
		parseRollupCSV,
		parseRollupMarkdown,
		detectJsonSchema,
		detectCsvSchema,
		detectFrontmatterSchema,
	} = await loadParsers();
	const [jsonContent, csvContent, basesContent, markdownContent] = await Promise.all([
		readV9RollupFixture("range-v9.json"),
		readV9RollupFixture("range-v9.csv"),
		readV9RollupFixture("range-v9-bases.md"),
		readV9RollupFixture("range-v9.md"),
	]);

	const rangeRollups = [
		parseRollupJSON(jsonContent),
		parseRollupCSV(csvContent),
		parseRollupMarkdown(basesContent),
		parseRollupMarkdown(markdownContent),
	];
	for (const rollup of rangeRollups) {
		assert.ok(rollup);
		assert.equal(rollup.schemaVersion, 9);
		assert.equal(rollup.rollupPeriod, "range");
		assert.equal(rollup.periodId, "2026-07-06_to_2026-07-11");
		assert.equal(rollup.calendarTimezone, "UTC");
		assert.equal(rollup.calendar_timezone, "UTC");
		assert.equal(rollup.sourceSchemaVersion, 8);
		assert.equal(rollup.rollupRulesVersion, 8);
	}
	assert.equal(rangeRollups[0].metrics?.steps.primaryValue, 17500);
	assert.equal(rangeRollups[0].metrics?.steps.statistics.sum, 17500);
	assert.equal(rangeRollups[1].metrics?.steps.primaryValue, 17500);
	assert.equal(rangeRollups[2].metrics?.steps.primaryValue, 17500);
	assert.deepEqual(rangeRollups[0].sourceDates, ["2026-07-06", "2026-07-08", "2026-07-11"]);

	assert.deepEqual(detectJsonSchema(jsonContent), {
		kind: "rollup-summary",
		version: 9,
		format: "json",
		schema: "healthmd.rollup_summary",
		isFutureVersion: false,
	});
	assert.deepEqual(detectCsvSchema(csvContent), {
		kind: "rollup-summary",
		version: 9,
		format: "csv",
		schema: "healthmd.rollup_summary",
		isFutureVersion: false,
	});
	assert.equal(detectFrontmatterSchema({
		schema: "healthmd.rollup_summary",
		schema_version: 9,
		rollup_period: "range",
	}).isFutureVersion, false);

	const [v8Json, v8Csv, v8Bases, v8Markdown] = await Promise.all([
		readRollupFixture(8, "weekly.json"),
		readRollupFixture(8, "weekly.csv"),
		readRollupFixture(8, "weekly-bases.md"),
		readRollupFixture(8, "weekly.md"),
	]);
	const v8CalendarRollups = [
		parseRollupJSON(v8Json),
		parseRollupCSV(v8Csv),
		parseRollupMarkdown(v8Bases),
		parseRollupMarkdown(v8Markdown),
	];
	for (const [index, rollup] of v8CalendarRollups.entries()) {
		assert.ok(rollup);
		assert.equal(rollup.schemaVersion, index === 1 ? undefined : 8);
		assert.equal(rollup.rollupPeriod, "weekly");
		assert.equal(rollup.periodId, "2026-W28");
		assert.equal(rollup.startDate, "2026-07-06");
		assert.equal(rollup.endDate, "2026-07-12");
		assert.equal(rollup.metrics?.steps.primaryValue, 17500);
	}
});

test("v9 roll-up parsers require calendar_timezone while v8 remains historical-compatible", async () => {
	const { parseRollupJSON, parseRollupCSV, parseRollupMarkdown } = await loadParsers();
	const [v9Json, v9Csv, v9Bases, v9Markdown, v8Json, v8Csv, v8Bases, v8Markdown] = await Promise.all([
		readV9RollupFixture("range-v9.json"),
		readV9RollupFixture("range-v9.csv"),
		readV9RollupFixture("range-v9-bases.md"),
		readV9RollupFixture("range-v9.md"),
		readRollupFixture(8, "weekly.json"),
		readRollupFixture(8, "weekly.csv"),
		readRollupFixture(8, "weekly-bases.md"),
		readRollupFixture(8, "weekly.md"),
	]);
	const jsonWithoutTimezone = JSON.parse(v9Json);
	delete jsonWithoutTimezone.calendar_timezone;
	const csvWithoutTimezone = v9Csv
		.replace(",Calendar Timezone,", ",")
		.replaceAll(",8,UTC,range,", ",8,range,");

	assert.equal(parseRollupJSON(JSON.stringify(jsonWithoutTimezone)), null);
	assert.equal(parseRollupCSV(csvWithoutTimezone), null);
	assert.equal(parseRollupMarkdown(v9Bases.replace(/^calendar_timezone:.*\n/m, "")), null);
	assert.equal(parseRollupMarkdown(v9Markdown.replace(/^calendar_timezone:.*\n/m, "")), null);
	assert.equal(parseRollupJSON(JSON.stringify({ ...JSON.parse(v9Json), calendarTimezone: "America/New_York" })), null);

	for (const rollup of [
		parseRollupJSON(v8Json),
		parseRollupCSV(v8Csv),
		parseRollupMarkdown(v8Bases),
		parseRollupMarkdown(v8Markdown),
	]) {
		assert.ok(rollup);
		assert.equal(rollup.calendarTimezone, undefined);
		assert.equal(rollup.calendar_timezone, undefined);
	}
});

test("v9 roll-up parsers require the exact v8 source identity contract", async () => {
	const { parseRollupJSON, parseRollupCSV, parseRollupMarkdown } = await loadParsers();
	const [v9JsonContent, v9Csv, v9Bases, v9Markdown, v8JsonContent, v8Bases, v8Markdown] = await Promise.all([
		readV9RollupFixture("range-v9.json"),
		readV9RollupFixture("range-v9.csv"),
		readV9RollupFixture("range-v9-bases.md"),
		readV9RollupFixture("range-v9.md"),
		readRollupFixture(8, "weekly.json"),
		readRollupFixture(8, "weekly-bases.md"),
		readRollupFixture(8, "weekly.md"),
	]);
	const v9Json = JSON.parse(v9JsonContent);
	const sourceFields = [
		{
			canonical: "source_schema",
			alias: "sourceSchema",
			header: "Source Schema",
			csvAlias: "sourceSchema",
			expected: "healthmd.health_data",
			blank: " ",
			incompatible: "healthmd.other",
		},
		{
			canonical: "source_schema_version",
			alias: "sourceSchemaVersion",
			header: "Source Schema Version",
			csvAlias: "sourceSchemaVersion",
			expected: 8,
			blank: "",
			incompatible: 7,
		},
		{
			canonical: "rollup_rules_version",
			alias: "rollupRulesVersion",
			header: "Rollup Rules Version",
			csvAlias: "rollupRulesVersion",
			expected: 8,
			blank: "",
			incompatible: 9,
		},
	];

	const editCsvColumn = (content, headerName, replacement, remove = false) => {
		const rows = content.trimEnd().split("\n").map((line) => line.split(","));
		const index = rows[0].indexOf(headerName);
		assert.notEqual(index, -1);
		for (const [rowIndex, row] of rows.entries()) {
			if (remove) row.splice(index, 1);
			else if (rowIndex > 0) row[index] = String(replacement);
		}
		return `${rows.map((row) => row.join(",")).join("\n")}\n`;
	};

	for (const field of sourceFields) {
		const missing = { ...v9Json };
		delete missing[field.canonical];
		assert.equal(parseRollupJSON(JSON.stringify(missing)), null, `${field.canonical} is required in JSON`);
		assert.equal(parseRollupJSON(JSON.stringify({ ...v9Json, [field.canonical]: field.blank })), null);
		assert.equal(parseRollupJSON(JSON.stringify({ ...v9Json, [field.canonical]: field.incompatible })), null);

		for (const markdown of [v9Bases, v9Markdown]) {
			assert.equal(parseRollupMarkdown(markdown.replace(new RegExp(`^${field.canonical}:.*\\n`, "m"), "")), null);
			assert.equal(
				parseRollupMarkdown(markdown.replace(new RegExp(`^${field.canonical}:.*$`, "m"), `${field.canonical}: ""`)),
				null
			);
			assert.equal(
				parseRollupMarkdown(markdown.replace(new RegExp(`^${field.canonical}:.*$`, "m"), `${field.canonical}: ${field.incompatible}`)),
				null
			);
		}

		assert.equal(parseRollupCSV(editCsvColumn(v9Csv, field.header, "", true)), null);
		assert.equal(parseRollupCSV(editCsvColumn(v9Csv, field.header, "")), null);
		assert.equal(parseRollupCSV(editCsvColumn(v9Csv, field.header, field.incompatible)), null);
	}

	const aliasOnlyJson = { ...v9Json };
	for (const field of sourceFields) {
		delete aliasOnlyJson[field.canonical];
		aliasOnlyJson[field.alias] = field.expected;
	}
	assert.ok(parseRollupJSON(JSON.stringify(aliasOnlyJson)), "camelCase source aliases remain supported");
	for (const markdown of [v9Bases, v9Markdown]) {
		const aliasOnly = sourceFields.reduce(
			(content, field) => content.replace(field.canonical, field.alias),
			markdown
		);
		assert.ok(parseRollupMarkdown(aliasOnly));
	}
	const aliasOnlyCsv = sourceFields.reduce(
		(content, field) => content.replace(field.header, field.csvAlias),
		v9Csv
	);
	assert.ok(parseRollupCSV(aliasOnlyCsv));

	const matchingAliasesJson = {
		...v9Json,
		...Object.fromEntries(sourceFields.map((field) => [field.alias, field.expected])),
	};
	assert.ok(parseRollupJSON(JSON.stringify(matchingAliasesJson)));
	for (const markdown of [v9Bases, v9Markdown]) {
		assert.ok(parseRollupMarkdown(markdown, Object.fromEntries(
			sourceFields.map((field) => [field.alias, field.expected])
		)));
	}
	const csvLines = v9Csv.trimEnd().split("\n");
	const matchingCsvAliases = csvLines.map((line, index) => `${line},${sourceFields
		.map((field) => index === 0 ? field.csvAlias : field.expected)
		.join(",")}`).join("\n");
	assert.ok(parseRollupCSV(matchingCsvAliases));
	for (const field of sourceFields) {
		const conflictingCsvAlias = csvLines.map((line, index) => `${line},${index === 0 ? field.csvAlias : field.incompatible}`).join("\n");
		assert.equal(parseRollupCSV(conflictingCsvAlias), null, `${field.csvAlias} must equal its CSV alias`);
	}

	const v8Json = JSON.parse(v8JsonContent);
	for (const field of sourceFields) delete v8Json[field.canonical];
	assert.ok(parseRollupJSON(JSON.stringify(v8Json)), "v8 JSON remains compatible without source identity metadata");
	for (const markdown of [v8Bases, v8Markdown]) {
		const withoutSourceIdentity = sourceFields.reduce(
			(content, field) => content.replace(new RegExp(`^${field.canonical}:.*\\n`, "m"), ""),
			markdown
		);
		assert.ok(parseRollupMarkdown(withoutSourceIdentity), "v8 Markdown/Bases remain historical-compatible");
	}
});

test("roll-up object parsers reject contradictory contract aliases", async () => {
	const { parseRollupJSON, parseRollupMarkdown } = await loadParsers();
	const [jsonContent, basesContent, markdownContent] = await Promise.all([
		readV9RollupFixture("range-v9.json"),
		readV9RollupFixture("range-v9-bases.md"),
		readV9RollupFixture("range-v9.md"),
	]);
	const json = JSON.parse(jsonContent);
	const matchingAliases = {
		...json,
		Schema: json.schema,
		Type: json.type,
		schemaVersion: json.schema_version,
		rollupPeriod: json.rollup_period,
		periodId: json.period_id,
		startDate: json.start_date,
		endDate: json.end_date,
		calendarTimezone: json.calendar_timezone,
		daysExpected: json.days_expected,
		daysCounted: json.days_counted,
		coveragePercent: json.coverage_percent,
		sourceSchema: json.source_schema,
		sourceSchemaVersion: json.source_schema_version,
		rollupRulesVersion: json.rollup_rules_version,
		generatedAt: json.generated_at,
		sourceDates: json.source_dates,
	};
	assert.ok(parseRollupJSON(JSON.stringify(matchingAliases)), "matching aliases remain valid");

	const contradictoryAliases = [
		["Schema", "healthmd.health_data"],
		["Type", "health-data"],
		["schemaVersion", 8],
		["rollupPeriod", "weekly"],
		["periodId", "2026-07-06_to_2026-07-10"],
		["startDate", "2026-07-07"],
		["endDate", "2026-07-12"],
		["calendarTimezone", "America/New_York"],
		["daysExpected", json.days_expected + 1],
		["daysCounted", json.days_counted + 1],
		["coveragePercent", json.coverage_percent + 1],
		["sourceSchema", "healthmd.other"],
		["sourceSchemaVersion", json.source_schema_version + 1],
		["rollupRulesVersion", json.rollup_rules_version + 1],
		["generatedAt", "2026-07-14T12:00:00Z"],
		["sourceDates", [...json.source_dates, "2026-07-12"]],
	];
	for (const [alias, value] of contradictoryAliases) {
		assert.equal(
			parseRollupJSON(JSON.stringify({ ...json, [alias]: value })),
			null,
			`${alias} must agree with its canonical alias`
		);
	}

	for (const content of [basesContent, markdownContent]) {
		for (const [alias, value] of contradictoryAliases) {
			assert.equal(
				parseRollupMarkdown(content, { [alias]: value }),
				null,
				`${alias} must agree with frontmatter`
			);
		}
	}
});

test("JSON, Markdown, and Bases roll-ups require every explicit identity field to match", async () => {
	const { parseRollupJSON, parseRollupMarkdown } = await loadParsers();
	const [jsonContent, basesContent, markdownContent] = await Promise.all([
		readV9RollupFixture("range-v9.json"),
		readV9RollupFixture("range-v9-bases.md"),
		readV9RollupFixture("range-v9.md"),
	]);
	const json = JSON.parse(jsonContent);

	assert.ok(parseRollupJSON(JSON.stringify({ ...json, schema: undefined })));
	assert.ok(parseRollupJSON(JSON.stringify({ ...json, type: undefined })));
	assert.equal(parseRollupJSON(JSON.stringify({ ...json, schema: "healthmd.health_data" })), null);
	assert.equal(parseRollupJSON(JSON.stringify({ ...json, type: "health-data" })), null);

	for (const content of [basesContent, markdownContent]) {
		assert.ok(parseRollupMarkdown(content.replace(/^schema:.*\n/m, "")));
		assert.ok(parseRollupMarkdown(content.replace(/^type:.*\n/m, "")));
		assert.equal(
			parseRollupMarkdown(content.replace(/^schema:.*$/m, "schema: healthmd.health_data")),
			null
		);
		assert.equal(
			parseRollupMarkdown(content.replace(/^type:.*$/m, "type: health-data")),
			null
		);
	}
});

test("v9 roll-up CSV requires the exact nonblank Schema contract while legacy CSV stays structural", async () => {
	const { parseRollupCSV, detectCsvSchema } = await loadParsers();
	const [v9Csv, v8Csv] = await Promise.all([
		readV9RollupFixture("range-v9.csv"),
		readRollupFixture(8, "weekly.csv"),
	]);
	const lines = v9Csv.trimEnd().split("\n");
	const withoutSchema = lines.map((line) => line.split(",").slice(1).join(",")).join("\n");
	const blankSchema = lines.map((line, index) => index === 0 ? line : line.replace(/^[^,]*/, "")).join("\n");
	const wrongSchema = v9Csv.replaceAll("healthmd.rollup_summary,9", "healthmd.rollup-summary,9");

	for (const content of [withoutSchema, blankSchema, wrongSchema]) {
		assert.equal(parseRollupCSV(content), null);
		assert.equal(detectCsvSchema(content).kind, "unknown");
	}
	assert.ok(parseRollupCSV(v8Csv), "historical unversioned CSV remains accepted");
	assert.equal(detectCsvSchema(v8Csv).version, 0);
});

test("roll-up CSV rejects contradictory duplicate contract columns", async () => {
	const { parseRollupCSV } = await loadParsers();
	const content = (await readV9RollupFixture("range-v9.csv")).trimEnd();
	const lines = content.split("\n");
	const matching = lines.map((line, index) => `${line},${index === 0 ? "periodId" : "2026-07-06_to_2026-07-11"}`).join("\n");
	const contradictory = lines.map((line, index) => `${line},${index === 0 ? "periodId" : "other-period"}`).join("\n");
	assert.ok(parseRollupCSV(matching), "matching duplicate aliases remain valid");
	assert.equal(parseRollupCSV(contradictory), null);
});

test("roll-up parsers reject explicit malformed schema versions instead of treating them as legacy", async () => {
	const { parseRollupJSON, parseRollupCSV, parseRollupMarkdown } = await loadParsers();
	const [v8Json, v8Bases, v8Markdown, v9Csv] = await Promise.all([
		readRollupFixture(8, "weekly.json"),
		readRollupFixture(8, "weekly-bases.md"),
		readRollupFixture(8, "weekly.md"),
		readV9RollupFixture("range-v9.csv"),
	]);
	const malformedJson = JSON.parse(v8Json);
	malformedJson.schema_version = "not-a-version";

	const csvRows = v9Csv.trimEnd().split("\n").map((line) => line.split(","));
	const csvHeader = csvRows[0];
	for (const row of csvRows.slice(1)) {
		row[csvHeader.indexOf("Schema Version")] = "not-a-version";
		row[csvHeader.indexOf("Period")] = "weekly";
		row[csvHeader.indexOf("Period ID")] = "2026-W28";
		row[csvHeader.indexOf("End Date")] = "2026-07-12";
	}
	const malformedCsv = `${csvRows.map((row) => row.join(",")).join("\n")}\n`;

	assert.equal(parseRollupJSON(JSON.stringify(malformedJson)), null);
	assert.equal(parseRollupCSV(malformedCsv), null);
	assert.equal(parseRollupMarkdown(v8Bases.replace("schema_version: 8", "schema_version: not-a-version")), null);
	assert.equal(parseRollupMarkdown(v8Markdown.replace("schema_version: 8", "schema_version: not-a-version")), null);
});

test("roll-up parsers reject invalid schema-version and period combinations in every format", async () => {
	const { parseRollupJSON, parseRollupCSV, parseRollupMarkdown } = await loadParsers();
	const [v9Json, v9Csv, v9Bases, v9Markdown, v8Json, v8Csv, v8Bases, v8Markdown] = await Promise.all([
		readV9RollupFixture("range-v9.json"),
		readV9RollupFixture("range-v9.csv"),
		readV9RollupFixture("range-v9-bases.md"),
		readV9RollupFixture("range-v9.md"),
		readRollupFixture(8, "weekly.json"),
		readRollupFixture(8, "weekly.csv"),
		readRollupFixture(8, "weekly-bases.md"),
		readRollupFixture(8, "weekly.md"),
	]);

	const invalidV9Calendars = [
		parseRollupJSON(v9Json
			.replace('"rollup_period" : "range"', '"rollup_period" : "weekly"')
			.replace('"period_id" : "2026-07-06_to_2026-07-11"', '"period_id" : "2026-W28"')
			.replace('"end_date" : "2026-07-11"', '"end_date" : "2026-07-12"')),
		parseRollupCSV(v9Csv.replace(",range,2026-07-06_to_2026-07-11,2026-07-06,2026-07-11,", ",weekly,2026-W28,2026-07-06,2026-07-12,")),
		parseRollupMarkdown(v9Bases
			.replace("rollup_period: range", "rollup_period: weekly")
			.replace('period_id: "2026-07-06_to_2026-07-11"', 'period_id: "2026-W28"')
			.replace("end_date: 2026-07-11", "end_date: 2026-07-12")),
		parseRollupMarkdown(v9Markdown
			.replace("rollup_period: range", "rollup_period: weekly")
			.replace("period_id: 2026-07-06_to_2026-07-11", "period_id: 2026-W28")
			.replace("end_date: 2026-07-11", "end_date: 2026-07-12")),
	];
	const invalidV8Ranges = [
		parseRollupJSON(v8Json
			.replace('"rollup_period" : "weekly"', '"rollup_period" : "range"')
			.replace('"period_id" : "2026-W28"', '"period_id" : "2026-07-06_to_2026-07-12"')),
		parseRollupCSV(v8Csv.replaceAll("weekly,2026-W28,2026-07-06,2026-07-12,", "range,2026-07-06_to_2026-07-12,2026-07-06,2026-07-12,")),
		parseRollupMarkdown(v8Bases
			.replace("rollup_period: weekly", "rollup_period: range")
			.replace('period_id: "2026-W28"', 'period_id: "2026-07-06_to_2026-07-12"')),
		parseRollupMarkdown(v8Markdown
			.replace("rollup_period: weekly", "rollup_period: range")
			.replace("period_id: 2026-W28", "period_id: 2026-07-06_to_2026-07-12")),
	];
	for (const rollup of [...invalidV9Calendars, ...invalidV8Ranges]) assert.equal(rollup, null);
});

test("roll-up parsers reject unknown future versions above v9 in every format", async () => {
	const { parseRollupJSON, parseRollupCSV, parseRollupMarkdown } = await loadParsers();
	const [jsonContent, csvContent, basesContent, markdownContent] = await Promise.all([
		readV9RollupFixture("range-v9.json"),
		readV9RollupFixture("range-v9.csv"),
		readV9RollupFixture("range-v9-bases.md"),
		readV9RollupFixture("range-v9.md"),
	]);
	const futureRollups = [
		parseRollupJSON(jsonContent.replace('"schema_version" : 9', '"schema_version" : 10')),
		parseRollupCSV(csvContent.replace("healthmd.rollup_summary,9", "healthmd.rollup_summary,10")),
		parseRollupMarkdown(basesContent.replace("schema_version: 9", "schema_version: 10")),
		parseRollupMarkdown(markdownContent.replace("schema_version: 9", "schema_version: 10")),
	];
	for (const rollup of futureRollups) assert.equal(rollup, null);
});

test("roll-up period IDs use canonical grammar and exactly match their date spans", async () => {
	const { parseRollupJSON } = await loadParsers();
	const rollup = (schemaVersion, rollupPeriod, periodId, startDate, endDate) => JSON.stringify({
		type: "health_rollup",
		schema: "healthmd.rollup_summary",
		...(schemaVersion === undefined ? {} : { schema_version: schemaVersion }),
		...(schemaVersion === 9 ? {
			calendar_timezone: "UTC",
			source_schema: "healthmd.health_data",
			source_schema_version: 8,
			rollup_rules_version: 8,
		} : {}),
		rollup_period: rollupPeriod,
		period_id: periodId,
		start_date: startDate,
		end_date: endDate,
	});

	const valid = [
		rollup(8, "weekly", "2020-W53", "2020-12-28", "2021-01-03"),
		rollup(8, "monthly", "2024-02", "2024-02-01", "2024-02-29"),
		rollup(8, "yearly", "2024", "2024-01-01", "2024-12-31"),
		rollup(9, "range", "2024-02-01_to_2024-02-29", "2024-02-01", "2024-02-29"),
		rollup(undefined, "weekly", "2026-W28", "2026-07-06", "2026-07-12"),
	];
	for (const content of valid) assert.ok(parseRollupJSON(content));

	const invalid = [
		rollup(8, "weekly", "2020-W54", "2020-12-28", "2021-01-03"),
		rollup(8, "weekly", "2020-W53", "2020-12-29", "2021-01-04"),
		rollup(8, "monthly", "2024-2", "2024-02-01", "2024-02-29"),
		rollup(8, "monthly", "2024-02", "2024-02-01", "2024-02-28"),
		rollup(8, "yearly", "24", "2024-01-01", "2024-12-31"),
		rollup(8, "yearly", "2024", "2024-01-02", "2024-12-31"),
		rollup(9, "range", "2024-02-01-to-2024-02-29", "2024-02-01", "2024-02-29"),
		rollup(9, "range", "2024-02-01_to_2024-02-28", "2024-02-01", "2024-02-29"),
		rollup(9, "range", "2024-02-30_to_2024-03-01", "2024-02-30", "2024-03-01"),
		rollup(9, "range", "2024-03-02_to_2024-03-01", "2024-03-02", "2024-03-01"),
	];
	for (const content of invalid) assert.equal(parseRollupJSON(content), null);
});

test("roll-up CSV requires every row to retain first-row contract metadata", async () => {
	const { parseRollupCSV } = await loadParsers();
	const content = (await readV9RollupFixture("range-v9.csv")).trimEnd();
	const [headerLine, firstRowLine] = content.split("\n");
	assert.ok(parseRollupCSV(`${headerLine}\n${firstRowLine}\n${firstRowLine}\n`));

	const headers = headerLine.split(",");
	const metadataColumns = [
		"Schema",
		"Schema Version",
		"Source Schema",
		"Source Schema Version",
		"Rollup Rules Version",
		"Calendar Timezone",
		"Period",
		"Period ID",
		"Start Date",
		"End Date",
		"Days Expected",
		"Days Counted",
		"Coverage Percent",
	];
	for (const column of metadataColumns) {
		const secondRow = firstRowLine.split(",");
		const index = headers.indexOf(column);
		assert.notEqual(index, -1);
		secondRow[index] = `${secondRow[index]}-mismatch`;
		assert.equal(
			parseRollupCSV(`${headerLine}\n${firstRowLine}\n${secondRow.join(",")}\n`),
			null,
			`${column} must match the first row`
		);
	}
});

test("high-record-count CSV archives collapse to compact counts", async () => {
	const { parseCSV } = await loadParsers();
	const manifest = JSON.stringify({
		schema: "healthmd.healthkit_records",
		schema_version: 1,
		capture_status: "complete",
		query_manifest: { results: [{ status: "success" }] },
		integrity_warnings: [],
	}).replaceAll('"', '""');
	const rawRows = Array.from({ length: 10000 }, (_, index) =>
		`2026-07-16,Raw HealthKit,Raw HealthKit Record,"{""original_uuid"":""${index}"",""payload"":""private-${index}""}",json,`
	).join("\n");
	const [day] = parseCSV(`Date,Category,Metric,Value,Unit,Timestamp
2026-07-16,Metadata,schema,healthmd.health_data,,
2026-07-16,Metadata,schema_version,7,,
2026-07-16,Raw HealthKit,Raw Capture Status,complete,status,
2026-07-16,Raw HealthKit,Archive Manifest,"${manifest}",json,
${rawRows}`);
	assert.equal(day.rawCapture?.recordCount, 10000);
	assert.ok(JSON.stringify(day).length < 3000);
	assert.ok(!JSON.stringify(day).includes("private-9999"));
});

test("large and future source-record archives never enter dashboard data", async () => {
	const { parseJSON } = await loadParsers();
	const marker = "private-payload-marker";
	// Stays below the 512 KiB fast-path threshold so this test keeps covering the
	// selective parser's detailed diagnostics (record counts, query manifests).
	// Oversized archives are covered by the fast-path tests below.
	const day = parseJSON(JSON.stringify({
		schema: "healthmd.health_data",
		schema_version: 7,
		type: "health-data",
		date: "2026-07-16",
		raw_capture_status: "complete",
		activity: { steps: 0, activeCalories: 0, exerciseMinutes: 0, walkingRunningDistanceKm: 0 },
		healthkit_record_archive: {
			schema: "healthmd.healthkit_records",
			schema_version: 2,
			capture_status: "complete",
			records: [{ payload: marker.repeat(20000) }],
			external_records: [],
			query_manifest: { results: [] },
			integrity_warnings: [],
		},
	}));
	assert.ok(day);
	assert.equal(day.activity?.steps, 0);
	assert.equal(day.rawCapture?.recordCount, 1);
	assert.equal(day.rawCapture?.archiveVersion, 2);
	assert.ok(day.rawCapture?.validationIssues?.some((issue) => issue.includes("archive v2")));
	const cached = JSON.stringify(day);
	assert.ok(cached.length < 5000);
	assert.ok(!cached.includes(marker));
});

test("oversized source-record archives preserve summary fields that follow the archive", async () => {
	const { parseJSON } = await loadParsers();
	const archivePadding = "x".repeat(600_000);
	const content = JSON.stringify({
		type: "health-data",
		date: "2026-08-10",
		schema: "healthmd.health_data",
		schema_version: 7,
		raw_capture_status: "complete",
		activity: { steps: 1234 },
		healthkit_record_archive: {
			schema: "healthmd.healthkit_records",
			schema_version: 1,
			capture_status: "complete",
			records: [{ metadata: archivePadding }],
		},
		heart: { restingHeartRate: 57 },
		vitals: { respiratoryRate: 14 },
	});

	const day = parseJSON(content);
	assert.equal(day?.activity?.steps, 1234);
	assert.equal(day?.heart?.restingHeartRate, 57);
	assert.equal(day?.vitals?.respiratoryRate, 14);
	assert.equal(day?.rawCapture?.status, "complete");
	assert.equal(day?.rawCapture?.archiveVersion, 1);
	assert.equal(day?.rawCapture?.recordCount, undefined);
	assert.ok(!JSON.stringify(day).includes(archivePadding));
});

test("oversized archive as the final root property engages the fast path (real exporter layout)", async () => {
	const { parseJSON } = await loadParsers();
	const archivePadding = "x".repeat(600_000);
	// Mirrors apps/apple/HealthMd/Shared/Export/JSONExporter.swift: summary
	// sections precede the archive; nothing (or only diagnostics) follows it.
	const content = JSON.stringify({
		schema: "healthmd.health_data",
		schema_version: 7,
		date: "2026-08-10",
		type: "health-data",
		time_context: { calendar_timezone: "America/Chicago", timestamp_timezone: "UTC" },
		unit_system: "metric",
		units: { steps: "count" },
		raw_capture_status: "complete",
		sleep: { totalDuration: 28800 },
		activity: { steps: 1234 },
		heart: { restingHeartRate: 57 },
		vitals: { respiratoryRate: 14 },
		mobility: { walkingSpeed: 1.3 },
		healthkit_record_archive: {
			schema: "healthmd.healthkit_records",
			schema_version: 2,
			capture_status: "complete",
			ownership: { device: { name: "iPhone" } },
			records: [{ metadata: archivePadding }],
			external_records: [],
			query_manifest: { results: [] },
			integrity_warnings: [],
		},
	});

	const day = parseJSON(content);
	assert.ok(day, "archive-last layout must parse");
	assert.equal(day.date, "2026-08-10");
	assert.equal(day.sleep?.totalDuration, 28800);
	assert.equal(day.activity?.steps, 1234);
	assert.equal(day.heart?.restingHeartRate, 57);
	assert.equal(day.vitals?.respiratoryRate, 14);
	assert.equal(day.mobility?.walkingSpeed, 1.3);
	assert.equal(day.unitSystem, "metric");
	assert.equal(day.timeContext?.calendarTimezone, "America/Chicago");
	assert.equal(day.rawCapture?.status, "complete");
	// Compact envelope diagnostics: identity and version survive, detailed
	// record counts do not (that would require walking the archive).
	assert.equal(day.rawCapture?.archiveVersion, 2);
	assert.equal(day.rawCapture?.archiveSchema, "healthmd.healthkit_records");
	assert.equal(day.rawCapture?.recordCount, undefined);
	assert.ok(day.rawCapture?.validationIssues?.some((issue) => issue.includes("archive v2")));
	const cached = JSON.stringify(day);
	assert.ok(cached.length < 5000);
	assert.ok(!cached.includes(archivePadding));
});

test("oversized archive followed only by diagnostics preserves them and the capture summary", async () => {
	const { parseJSON } = await loadParsers();
	const archivePadding = "x".repeat(600_000);
	const content = JSON.stringify({
		schema: "healthmd.health_data",
		schema_version: 7,
		date: "2026-08-12",
		type: "health-data",
		raw_capture_status: "partial",
		activity: { steps: 99 },
		healthkit_record_archive: {
			schema: "healthmd.healthkit_records",
			schema_version: 1,
			capture_status: "partial",
			records: [{ metadata: archivePadding }],
		},
		diagnostics: { partial_failures: [{ query: "heartRate", error: "denied" }] },
	});

	const day = parseJSON(content);
	assert.ok(day);
	assert.equal(day.activity?.steps, 99);
	assert.equal(day.rawCapture?.status, "partial");
	assert.equal(day.rawCapture?.recordCount, undefined);
	// Root diagnostics live outside the archive and must survive the splice.
	assert.equal(day.rawCapture?.partialFailureCount, 1);
	assert.ok(!JSON.stringify(day).includes(archivePadding));
});

test("oversized archive mid-file preserves following sections regardless of key order", async () => {
	const { parseJSON } = await loadParsers();
	const archivePadding = "x".repeat(600_000);
	const content = JSON.stringify({
		schema: "healthmd.health_data",
		schema_version: 7,
		date: "2026-08-11",
		type: "health-data",
		raw_capture_status: "complete",
		healthkit_record_archive: {
			schema: "healthmd.healthkit_records",
			schema_version: 1,
			capture_status: "complete",
			records: [{ metadata: archivePadding }],
		},
		// Sections ordered so that a key-list suffix heuristic anchored on the
		// first alphabetically-listed root key would splice past "vitals".
		vitals: { respiratoryRate: 14 },
		heart: { restingHeartRate: 57 },
		workouts: [{ type: "walking", startTimeISO: "2026-08-11T07:00:00Z", duration: 30 }],
	});

	const day = parseJSON(content);
	assert.ok(day);
	assert.equal(day.vitals?.respiratoryRate, 14);
	assert.equal(day.heart?.restingHeartRate, 57);
	assert.equal(day.workouts?.length, 1);
	assert.equal(day.rawCapture?.status, "complete");
	assert.equal(day.rawCapture?.recordCount, undefined);
	assert.ok(!JSON.stringify(day).includes(archivePadding));
});

test("nested archive keys never hijack the fast path away from the real root archive", async () => {
	const { parseJSON } = await loadParsers();
	const archivePadding = "x".repeat(600_000);
	const content = JSON.stringify({
		schema: "healthmd.health_data",
		schema_version: 7,
		date: "2026-08-13",
		type: "health-data",
		raw_capture_status: "complete",
		notes: {
			detail: "keep me",
			healthkit_record_archive: {
				schema: "healthmd.healthkit_records",
				schema_version: 1,
				capture_status: "complete",
				records: [{ metadata: archivePadding }],
			},
		},
		healthkit_record_archive: {
			schema: "healthmd.healthkit_records",
			schema_version: 1,
			capture_status: "complete",
			records: [{ payload: "real-archive-record" }],
		},
	});

	const day = parseJSON(content);
	assert.ok(day);
	assert.equal(day.date, "2026-08-13");
	// The fast path must decline so the real root archive drives capture
	// diagnostics instead of the nested decoy: if the decoy hijacked the splice,
	// the root archive would be materialized into the day and the decoy's compact
	// metadata would answer for it.
	assert.equal(day.rawCapture?.recordCount, 1);
	assert.equal(day.rawCapture?.archiveVersion, 1);
	const cached = JSON.stringify(day);
	assert.ok(!cached.includes("real-archive-record"), "the root archive must stay out of dashboard data");
});

test("wake-date JSON retains atomic authority and Android Light stays distinct", async () => {
	const { parseJSON } = await loadParsers();
	const context = {
		calendar_timezone: "America/New_York", timestamp_timezone: "UTC",
		sleep_day_attribution: "morning_ends", sleep_owner_day_rule: "session_end_date", sleep_interval_clipping: "none",
	};
	for (const [version, profile] of [[11, "apple-v11"], [6, "android-sleep-v6"]]) {
		const source = { type: "health-data", date: "2026-08-10", schema: "healthmd.health_data", schema_version: version,
			schema_profile: profile, time_context: context, sleep: { totalDuration: 27900, lightSleep: 15000 } };
		const parsed = parseJSON(JSON.stringify(source));
		assert.equal(parsed?.timeContext?.sleep_day_attribution, "morning_ends");
		assert.equal(parsed?.schema_profile, profile);
		if (version === 6) {
			assert.equal(parsed.sleep.lightSleep, 15000);
			assert.equal(parsed.sleep.coreSleep, undefined);
			assert.equal(parsed.canonicalMetrics?.sleep_light_hours, 15000 / 3600);
		}
		for (const change of [
			{ schema_version: 8 }, { schema_profile: "apple-v10" }, { time_context: {} },
			{ time_context: { ...context, sleep_interval_clipping: "noon" } },
			{ time_context: { ...context, calendar_timezone: "Invalid/Timezone" } },
			{ time_context: { ...context, sleep_day_attribution: undefined } },
		]) assert.equal(parseJSON(JSON.stringify({ ...source, ...change })), null);
	}
});

test("wake-date CSV and Markdown preserve profile, Light and exact source clocks", async () => {
	const { parseCSV, parseMarkdown } = await loadParsers();
	const metadata = {
		schema: "healthmd.health_data", schema_version: 6, schema_profile: "android-sleep-v6",
		"time_context.calendar_timezone": "America/New_York", "time_context.timestamp_timezone": "UTC",
		"time_context.sleep_day_attribution": "morning_ends", "time_context.sleep_owner_day_rule": "session_end_date",
		"time_context.sleep_interval_clipping": "none",
	};
	const csv = "Date,Category,Metric,Value,Unit,Timestamp\n" + Object.entries(metadata)
		.map(([key, value]) => `2026-08-10,Metadata,${key},${value},,\n`).join("")
		+ "2026-08-10,Sleep,Total Sleep,7.75,hours,\n2026-08-10,Sleep,Light Sleep,4.25,hours,\n"
		+ "2026-08-10,Sleep,Bedtime,23:45,time,2026-08-10T03:45:00.123456789Z\n";
	const day = parseCSV(csv)[0];
	assert.equal(day?.timeContext?.sleep_day_attribution, "morning_ends");
	assert.equal(day?.sleep?.lightSleep, 15300);
	assert.equal(day?.sleep?.coreSleep, undefined);
	assert.equal(day?.sleep?.bedtimeISO, "2026-08-10T03:45:00.123456789Z");
	assert.equal(day?.canonicalMetrics?.sleep_light_hours, 4.25);
	assert.equal(day?.canonicalMetrics?.sleep_core_hours, undefined);
	assert.deepEqual(parseCSV(csv + "2026-08-10,Metadata,schema_version,8,,\n"), []);
	const markdown = "---\nschema: healthmd.health_data\nschema_version: 6\nschema_profile: android-sleep-v6\ndate: 2026-08-10\n"
		+ "time_context:\n  calendar_timezone: America/New_York\n  timestamp_timezone: UTC\n  sleep_day_attribution: morning_ends\n"
		+ "  sleep_owner_day_rule: session_end_date\n  sleep_interval_clipping: none\nsleep_total_hours: 7.75\nsleep_light_hours: 4.25\n---\n";
	const parsed = parseMarkdown(markdown);
	assert.equal(parsed?.sleep?.lightSleep, 15300);
	assert.equal(parsed?.sleep?.coreSleep, undefined);
	assert.equal(parsed?.timeContext?.sleep_day_attribution, "morning_ends");
	assert.equal(parseMarkdown(markdown.replace("session_end_date", "noon")), null);
	const noMetadata = "# 2026-08-10\n\n> Health.md sleep attribution: `morning_ends` (Morning ends); whole sessions by wake-up date.\n"
		+ "> Profile: `android-sleep-v6`; calendar timezone: `America/New_York`; timestamp timezone: `UTC`; owner rule: `session_end_date`; clipping: `none`.\n\n"
		+ "## Sleep\n- Total Sleep: 7.75 hours\n- Light Sleep: 4.25 hours\n";
	const note = parseMarkdown(noMetadata + "> Sleep summary facts: `{\"sleep_total_hours\":7.75,\"sleep_light_hours\":4.25}`\n");
	assert.equal(parseMarkdown(noMetadata), null, "rounded human prose is not successor summary authority");
	assert.equal(note?.schema_profile, "android-sleep-v6");
	assert.equal(note?.sleep?.lightSleep, 15300);
	assert.equal(parseMarkdown(noMetadata.replace("clipping: `none`", "clipping: `noon`")), null);
});


test("real Android SDK-boundary DST exports retain Light, ownership and exact CSV clocks", async () => {
	const { parseCSV, parseJSON, parseMarkdown } = await loadParsers();
	const directory = path.join(process.cwd(), "tests/fixtures/sleep-successor/android-sleep-v6-dst");
	for (const name of ["2026-11-01.json", "2026-11-01.csv", "2026-11-01.md", "2026-11-01-bases.md"]) {
		const text = await readFile(path.join(directory, name), "utf8");
		const day = name.endsWith(".json") ? parseJSON(text) : name.endsWith(".csv") ? parseCSV(text)[0] : parseMarkdown(text);
		assert.ok(day, name);
		assert.equal(day.date, "2026-11-01", name);
		assert.equal(day.schema_profile, "android-sleep-v6", name);
		assert.equal(day.timeContext?.sleep_day_attribution, "morning_ends", name);
		assert.equal(day.timeContext?.calendar_timezone, "America/New_York", name);
		assert.equal(day.sleep?.lightSleep, 36000.864, name);
		assert.equal(day.sleep?.coreSleep, undefined, name);
		assert.equal(day.sleep?.bedtime, "22:00", name);
		assert.equal(day.sleep?.wakeTime, "07:00", name);
		if (name.endsWith(".json") || name.endsWith(".csv")) {
			assert.equal(day.sleep?.bedtimeISO, "2026-11-01T02:00:00.123456789Z", name);
			assert.equal(day.sleep?.wakeTimeISO, "2026-11-01T12:00:00.987654321Z", name);
		}
	}
});


test("real Apple planner DST exports retain Core, whole-session quantities and source clocks", async () => {
	const { parseCSV, parseJSON, parseMarkdown } = await loadParsers();
	const directory = path.join(process.cwd(), "tests/fixtures/sleep-successor/apple-v11-dst");
	for (const name of ["2026-11-01.json", "2026-11-01.csv", "2026-11-01.md", "2026-11-01-bases.md"]) {
		const text = await readFile(path.join(directory, name), "utf8");
		const day = name.endsWith(".json") ? parseJSON(text) : name.endsWith(".csv") ? parseCSV(text)[0] : parseMarkdown(text);
		assert.ok(day, name);
		assert.equal(day.date, "2026-11-01", name);
		assert.equal(day.schema_profile, "apple-v11", name);
		assert.equal(day.timeContext?.sleep_day_attribution, "morning_ends", name);
		assert.equal(day.timeContext?.calendar_timezone, "America/New_York", name);
		assert.ok(Math.abs(day.sleep?.totalDuration - 55800.5) < 1e-8, name);
		assert.ok(Math.abs(day.sleep?.coreSleep - 3600.5) < 1e-8, name);
		assert.equal(day.sleep?.lightSleep, undefined, name);
		assert.equal(day.sleep?.bedtime, "22:00", name);
		assert.equal(day.sleep?.wakeTime, "12:30", name);
		if (name.endsWith(".json") || name.endsWith(".csv")) {
			assert.equal(day.sleep?.bedtimeISO, "2026-11-01T02:00:00.250000000Z", name);
			assert.equal(day.sleep?.wakeTimeISO, "2026-11-01T17:30:00.750000000Z", name);
		}
	}
});


test("native sleep successor fixture bytes match producer provenance", async () => {
	const directory = path.join(process.cwd(), "tests/fixtures/sleep-successor");
	const provenance = JSON.parse(await readFile(path.join(directory, "provenance.json"), "utf8"));
	assert.equal(provenance.synthetic, true);
	assert.match(provenance.producer_revision, /^[a-f0-9]{40}$/);
	assert.equal(Object.keys(provenance.sha256).length, 8);
	for (const [name, digest] of Object.entries(provenance.sha256)) {
		assert.equal(createHash("sha256").update(await readFile(path.join(directory, name))).digest("hex"), digest, name);
	}
});


test("wake-date range readers retain v11 source and atomic sleep authority in every format", async () => {
	const { parseRollupJSON, parseRollupCSV, parseRollupMarkdown } = await loadParsers();
	const directory = path.join(process.cwd(), "tests/fixtures/rollup-summary-v11");
	for (const name of ["range-v11.json", "range-v11.csv", "range-v11.md", "range-v11-bases.md"]) {
		const text = await readFile(path.join(directory, name), "utf8");
		const summary = name.endsWith(".json") ? parseRollupJSON(text) : name.endsWith(".csv") ? parseRollupCSV(text) : parseRollupMarkdown(text);
		assert.ok(summary, name);
		assert.equal(summary.schema_profile, "apple-rollup-v11", name);
		assert.equal(summary.source_schema_profile, "apple-v11", name);
		assert.equal(summary.sourceSchemaVersion, 11, name);
		assert.equal(summary.rollupRulesVersion, 11, name);
		assert.equal(summary.periodId, "2026-10-31_to_2026-11-03", name);
		assert.equal(summary.daysExpected, 4, name);
		assert.equal(summary.daysCounted, 2, name);
		assert.equal(summary.coveragePercent, 50, name);
		assert.equal(summary.timeContext?.calendar_timezone, "America/New_York", name);
		assert.equal(summary.timeContext?.sleep_day_attribution, "morning_ends", name);
		assert.equal(summary.metrics?.sleep_total_hours?.primaryValue, 8.25, name);
	}
	const source = JSON.parse(await readFile(path.join(directory, "range-v11.json"), "utf8"));
	for (const change of [{ source_schema_version: 8 }, { rollup_rules_version: 8 }, { schema_profile: "apple-v11" },
		{ source_schema_profile: "apple-v8" }, { time_context: {} }, { calendar_timezone: "UTC" },
		{ timeContext: { ...source.time_context, sleep_day_attribution: "night_begins" } }]) {
		assert.equal(parseRollupJSON(JSON.stringify({ ...source, ...change })), null);
	}
});

test("successor range metadata cannot be overridden by CSV siblings or cached frontmatter", async () => {
	const { parseRollupJSON, parseRollupCSV, parseRollupMarkdown } = await loadParsers();
	const directory = path.join(process.cwd(), "tests/fixtures/rollup-summary-v11");
	const csv = await readFile(path.join(directory, "range-v11.csv"), "utf8");
	const lines = csv.trimEnd().split("\n");
	lines[lines.length - 1] = lines[lines.length - 1].replace("morning_ends", "night_begins");
	assert.equal(parseRollupCSV(lines.join("\n") + "\n"), null);
	assert.equal(parseRollupCSV(csv.replace("Sleep Owner Day Rule", "Removed Ownership Column")), null);
	const markdown = await readFile(path.join(directory, "range-v11.md"), "utf8");
	assert.equal(parseRollupMarkdown(markdown, { calendar_timezone: "UTC", time_context: {
		calendar_timezone: "UTC", timestamp_timezone: "UTC", sleep_day_attribution: "morning_ends",
		sleep_owner_day_rule: "session_end_date", sleep_interval_clipping: "none",
	} }), null);
	const source = JSON.parse(await readFile(path.join(directory, "range-v11.json"), "utf8"));
	assert.equal(parseRollupJSON(JSON.stringify({ ...source, sourceSchemaProfile: "apple-v8" })), null);
	assert.equal(parseRollupJSON(JSON.stringify({ ...source, schemaProfile: "apple-v11" })), null);
});


test("native Apple range artifacts preserve whole-session Core and capture coverage in every reader", async () => {
	const { parseRollupJSON, parseRollupCSV, parseRollupMarkdown } = await loadParsers();
	const directory = path.join(process.cwd(), "tests/fixtures/rollup-summary-v11");
	for (const name of ["native-apple-v11.json", "native-apple-v11.csv", "native-apple-v11.md", "native-apple-v11-bases.md"]) {
		const text = await readFile(path.join(directory, name), "utf8");
		const summary = name.endsWith(".json") ? parseRollupJSON(text) : name.endsWith(".csv") ? parseRollupCSV(text) : parseRollupMarkdown(text);
		assert.ok(summary, name);
		assert.equal(summary.schema_profile, "apple-rollup-v11", name);
		assert.equal(summary.source_schema_profile, "apple-v11", name);
		assert.equal(summary.timeContext?.sleep_day_attribution, "morning_ends", name);
		assert.equal(summary.periodId, "2026-10-31_to_2026-11-03", name);
		assert.equal(summary.daysExpected, 4, name);
		assert.equal(summary.daysCounted, 2, name);
		assert.equal(summary.coveragePercent, 50, name);
		if (name.endsWith(".csv")) {
			assert.equal(summary.sourceDates, undefined, "CSV coverage counts cannot invent source dates");
		} else {
		assert.deepEqual(summary.sourceDates, ["2026-11-01", "2026-11-02"], name);
		}
		assert.equal(summary.metrics?.sleep_total_hours?.primaryValue, 8.25, name);
		assert.equal(summary.metrics?.sleep_core_hours?.primaryValue, 4.25, name);
		assert.equal(summary.metrics?.sleep_light_hours, undefined, name);
	}
});


test("range fixtures are pinned to the committed native and core producer bytes", async () => {
	const directory = path.join(process.cwd(), "tests/fixtures/rollup-summary-v11");
	const provenance = JSON.parse(await readFile(path.join(directory, "provenance.json"), "utf8"));
	assert.match(provenance.producer_revision, /^[a-f0-9]{40}$/);
	assert.equal(Object.keys(provenance.sha256).length, 8);
	for (const [name, digest] of Object.entries(provenance.sha256)) {
		assert.equal(createHash("sha256").update(await readFile(path.join(directory, name))).digest("hex"), digest, name);
	}
});

test('native individual capture fixtures retain exact producer bytes',async()=>{
 const root='tests/fixtures/native-individual-capture';
 const manifest=JSON.parse(await readFile(path.join(root,'provenance.json'),'utf8'));
 assert.equal(manifest.producer_repository,'CodyBontecou/health-md');
 assert.equal(manifest.producer_commit,'94f64895eca9c2739842acd3b7065cfbc7c5bd41');
 assert.equal(Object.keys(manifest.files).length,20);
 for(const [name,digest] of Object.entries(manifest.files))
  assert.equal(createHash('sha256').update(await readFile(path.join(root,name))).digest('hex'),digest,name);
});

test('individual sleep owner dates and invalid capture annotations are handled explicitly',async()=>{
 const {parseMarkdown}=await loadParsers();
 const note=await readFile('tests/fixtures/native-individual-capture/basic/Health/entries/sleep/2026_03_08_0000_sleep_total.md','utf8');
 const metadata=/^healthmd_capture_context_json: (.*)$/m.exec(note);
 const original=JSON.parse(JSON.parse(metadata[1]));
 const change=mutate=>{const value=structuredClone(original);mutate(value);return note.replace(metadata[0],`healthmd_capture_context_json: ${JSON.stringify(JSON.stringify(value))}`);};
 const day=parseMarkdown(note);
 assert.equal(day.schema_profile,'apple-v11');
 assert.equal(day.individualEntryProjection,true);
 const sourceEvent=note.replace('date: 2026-03-08','date: 2026-03-07').replace('entry_kind: daily_aggregate','entry_kind: granular_compatibility');
 assert.equal(parseMarkdown(sourceEvent).date,'2026-03-08','parent capture owns a stage even when its source starts yesterday');
 for(const broken of [
  change(value=>{value.schema_profile='apple-v8';}),
  change(value=>{value.calendar_timezone='invalid/calendar';}),
  change(value=>{value.sleep_interval_clipping='noon';}),
  change(value=>{delete value.sleep_owner_date;}),
  change(value=>{value.sleep_owner_date='2026-02-30';}),
  change(value=>{value.unknown='unreviewed';}),
  note.replace('entry_kind: daily_aggregate','entry_kind: unknown'),
  note.replace(metadata[0],'healthmd_capture_context_json: "malformed"'),
  note.replace('---\n','---\nschema_profile: apple-v11\n'),
 ]) assert.equal(parseMarkdown(broken),null);
});

test('individual annotation names do not reserve custom metric keys on daily exports',async()=>{
 const {parseMarkdown}=await loadParsers();
 const daily=await readFile('tests/fixtures/native-individual-capture/basic/Health/2026-03-08.md','utf8');
 const withCustomKey=daily.replace('---\n','---\nhealthmd_capture_context_json: 42\n');
 const actual=parseMarkdown(withCustomKey);
 assert.ok(actual);
 assert.equal(actual.individualEntryProjection,undefined);
 assert.equal(actual.schema_profile,'apple-v11');
 assert.deepEqual(actual,parseMarkdown(daily));
});

test('scoped daily-note capture never adopts personal or retained historical facts', async()=>{
 const {parseMarkdown,parseJSON}=await loadParsers();
 const record=await readFile('tests/fixtures/native-individual-capture/basic/Health/2026-03-08.json','utf8');
 const metadata=JSON.stringify(JSON.stringify({kind:'healthmd_daily_capture',version:1,record_json:record}));
 const note=`---\ntitle: Personal journal\ndate: 1999-01-01\nsleep_deep_hours: 9\nhealthmd_injection_kind: daily_capture_v1\nhealthmd_daily_injection_v1: ${metadata}\n---\n# My journal\n## Thoughts\nMy thoughts.\n`;
 assert.deepEqual(parseMarkdown(note),parseJSON(record));
 assert.equal(parseMarkdown(note).date,'2026-03-08');
 assert.equal(parseMarkdown(note).sleep.deepSleep,undefined);
 for (const broken of [
  note.replace('daily_capture_v1','daily_capture_v2'),
  note.replace(metadata,'42'),
  note.replace(metadata,JSON.stringify('{broken')),
  note.replace(metadata,JSON.stringify(JSON.stringify({kind:'healthmd_daily_capture',version:2,record_json:record}))),
  note.replace(metadata,JSON.stringify(JSON.stringify({kind:'healthmd_daily_capture',version:1,record_json:record,extra:true}))),
  note.replace(metadata,JSON.stringify(JSON.stringify({kind:'healthmd_daily_capture',version:1,record_json:record.replaceAll('apple-v11','apple-v8')}))),
 ]) assert.equal(parseMarkdown(broken),null);
 assert.equal(parseMarkdown(note,{healthmd_daily_injection_v1:'stale cached record'}),null);
 const personal='---\ndate: 1999-01-01\nsteps: 10\n---\nMy journal';
 const spoof={healthmd_injection_kind:'daily_capture_v1',healthmd_daily_injection_v1:JSON.stringify({kind:'healthmd_daily_capture',version:1,record_json:record})};
 assert.equal(parseMarkdown(personal,spoof)?.schema_profile,undefined);
});

test('scoped daily-note grammar preserves distinct Android successor source semantics',async()=>{
 const {parseMarkdown,parseJSON}=await loadParsers();
 const source=await readFile('tests/fixtures/sleep-successor/android-sleep-v6-dst/2026-11-01.json','utf8');
 const metadata=JSON.stringify(JSON.stringify({kind:'healthmd_daily_capture',version:1,record_json:source}));
 const note=`---\ndate: 1999-01-01\nsleep_core_hours: 12\nhealthmd_injection_kind: daily_capture_v1\nhealthmd_daily_injection_v1: ${metadata}\n---\nPersonal text\n`;
 const actual=parseMarkdown(note);
 assert.deepEqual(actual,parseJSON(source));
 assert.equal(actual.schema_profile,'android-sleep-v6');
 assert.equal(actual.sleep.coreSleep,undefined);
});

test('native daily-note injections retain exact scoped source bytes and ignore historical fields',async()=>{
 const {parseMarkdown,parseJSON}=await loadParsers();
 const root='tests/fixtures/native-daily-note-capture/';
 const provenance=JSON.parse(await readFile(root+'provenance.json','utf8'));
 const {createHash}=await import('node:crypto');
 for(const [name,digest] of Object.entries(provenance.files))
  assert.equal(createHash('sha256').update(await readFile(root+name)).digest('hex'),digest);
 for(const mode of ['frontmatter','sections']) {
  const note=await readFile(root+mode+'.md','utf8');
  const source=await readFile(root+mode+'.json','utf8');
  const actual=parseMarkdown(note);
  assert.deepEqual(actual,parseJSON(source));
  assert.equal(actual.sleep.totalDuration,93600.5);
  assert.equal(actual.sleep.deepSleep,undefined);
  assert.equal(actual.activity.steps,42);
  assert.ok(note.includes('sleep_deep_hours: 9 # historical field'));
  assert.ok(note.includes('# Personal title\nKeep my introduction.'));
 }
 const replaced=await readFile(root+'night-replacement.md','utf8');
 // This personal note has no root date: clearing the scope cannot invent one.
 assert.equal(parseMarkdown(replaced),null);
 assert.equal(parseMarkdown(replaced.replace('---\n','---\ndate: 2026-03-08\n')),null,
  'old null-tombstoned captures cannot attest retained historical fields');
});

test('Night frontmatter update cannot adopt retained Morning detail tables',async()=>{
 const {parseMarkdown}=await loadParsers();
 const root='tests/fixtures/native-daily-note-capture/';
 const morning=await readFile(root+'sections.md','utf8');
 const night=await readFile(root+'night-replacement.md','utf8');
 const nightHeader=night.slice(0,night.indexOf('\n---\n')+5);
 const morningBody=morning.slice(morning.indexOf('\n---\n')+5);
 const mixed=nightHeader.replace('---\n','---\ndate: 2026-03-08\n')+morningBody;
 assert.equal(parseMarkdown(mixed),null,'old null tombstones cannot authorize a mixed personal note');
 const stepsOnly=morning.replace('---\n','---\ndate: 2026-03-08\n')
  .replace(/^healthmd_injection_kind: .*$/m,'healthmd_injection_kind: null')
  .replace(/^healthmd_daily_injection_v1: .*$/m,'healthmd_daily_injection_v1: null');
 assert.equal(parseMarkdown(stepsOnly),null,'retained Morning sleep must not become part of a steps-only Night capture');
});

test('native scoped transitions preserve the selected record in both attribution directions',async()=>{
 const {parseMarkdown,parseJSON}=await loadParsers();
 const root='tests/fixtures/native-daily-note-transitions/';
 const provenance=JSON.parse(await readFile(root+'provenance.json','utf8'));
 const {createHash}=await import('node:crypto');
 for(const [name,digest] of Object.entries(provenance.files)) {
  const bytes=await readFile(root+name);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),digest);
  if(!name.endsWith('.md')) continue;
  const note=bytes.toString('utf8');
  const source=await readFile(root+name.replace(/\.md$/,'.json'),'utf8');
  const actual=parseMarkdown(note);
  assert.deepEqual(actual,parseJSON(source),name);
  assert.equal(actual.sleep?.deepSleep,undefined,name+' cannot adopt retained historical fields');
  if(name.startsWith('restored-')) {
   assert.equal(actual.schema_profile,'apple-v11');
   assert.equal(actual.sleep.totalDuration,93600.5);
  } else {
   assert.equal(actual.schema_version,8);
   assert.equal(actual.schema_profile,undefined);
   assert.equal(actual.timeContext.sleep_day_attribution,undefined);
   if(name.endsWith('-steps.md')) assert.equal(actual.sleep?.totalDuration??0,0);
   else assert.equal(actual.sleep.totalDuration,3600.5);
   if(name.endsWith('-sleep.md')) assert.equal(actual.activity?.steps,undefined);
   else assert.equal(actual.activity.steps,42);
  }
 }
});

test('scoped historical captures require exact known schema and bounded clock authority',async()=>{
 const {parseMarkdown}=await loadParsers();
 const source=await readFile('tests/fixtures/native-daily-note-transitions/night-1-0-steps.json','utf8');
 const note=(record)=>`---\ndate: 2026-03-08\nsleep_total_hours: 26\nhealthmd_injection_kind: daily_capture_v1\nhealthmd_daily_injection_v1: ${JSON.stringify(JSON.stringify({kind:'healthmd_daily_capture',version:1,record_json:record}))}\n---\n`;
 assert.ok(parseMarkdown(note(source)));
 const record=JSON.parse(source);
 for(const malformed of [
  JSON.stringify({...record,schema_version:9}),
  JSON.stringify({...record,schema_version:'8'}),
  JSON.stringify({...record,schemaVersion:9}),
  JSON.stringify({...record,schemaVersion:8,schema_version:9}),
  source.replace('{','{"schema_version":8,'),
  JSON.stringify({...record,schema_profile:'unknown-night-profile'}),
  JSON.stringify({...record,healthkit_record_archive:{}}),
  JSON.stringify({...record,time_context:{...record.time_context,calendar_timezone:'Invalid/Timezone'}}),
  JSON.stringify({...record,time_context:{...record.time_context,timestamp_timezone:'America/New_York'}}),
  JSON.stringify({...record,time_context:{...record.time_context,sleep_day_attribution:'morning_ends'}}),
  JSON.stringify({...record,time_context:{...record.time_context,extra:'x'.repeat(4096)}}),
 ]) {
  assert.notEqual(malformed,source,'control must change source bytes');
  assert.equal(parseMarkdown(note(malformed)),null);
 }
});

test('consumer-only individual projection flags cannot come from JSON source',async()=>{
 const {parseJSON}=await loadParsers();
 const source=await readFile('tests/fixtures/native-individual-capture/basic/Health/2026-03-08.json','utf8');
 const poisoned=JSON.stringify({...JSON.parse(source),individualEntryProjection:true});
 assert.equal(parseJSON(poisoned).individualEntryProjection,undefined);
});

test('native scoped Night details survive selected section injection and remain absent from frontmatter-only captures',async()=>{
 const {parseMarkdown,parseJSON}=await loadParsers();
 const root='tests/fixtures/native-daily-note-details/';
 const provenance=JSON.parse(await readFile(root+'provenance.json','utf8'));
 const {createHash}=await import('node:crypto');
 for(const [name,digest] of Object.entries(provenance.files)) {
  const bytes=await readFile(root+name);
  assert.equal(createHash('sha256').update(bytes).digest('hex'),digest);
  if(!name.endsWith('.md')) continue;
  const json=await readFile(root+name.replace(/\.md$/,'.json'),'utf8');
  const actual=parseMarkdown(bytes.toString('utf8'));
  assert.deepEqual(actual,parseJSON(json),name);
  if(name.startsWith('night-')) {
   const [,initialSections,nightSections,selection]=name.replace(/\.md$/,'').split('-');
   const expectsDetail=nightSections==='1'&&selection!=='steps';
   assert.equal(actual.sleep?.sleepStages?.length??0,expectsDetail?1:0,name);
   if(expectsDetail) assert.equal(actual.sleep.sleepStages[0].durationSeconds,3600.5);
   if(selection==='steps') assert.equal(actual.sleep?.totalDuration??0,0);
   else assert.equal(actual.sleep.totalDuration,3600.5);
  } else assert.equal(actual.sleep.totalDuration,93600.5);
 }
});

test('native Android scoped note agrees with its accepted record and preserves Light',async()=>{
 const {parseMarkdown,parseJSON}=await loadParsers();
 const root='tests/fixtures/native-android-daily-note/';
 const provenance=JSON.parse(await readFile(root+'provenance.json','utf8'));
 for(const [name,digest] of Object.entries(provenance.files))
  assert.equal(createHash('sha256').update(await readFile(root+name)).digest('hex'),digest);
 for(const mode of ['false','true']) {
  const note=await readFile(root+'android-'+mode+'.md','utf8');
  const record=await readFile(root+'android-'+mode+'.json','utf8');
  const actual=parseMarkdown(note);
  assert.deepEqual(actual,parseJSON(record));
  assert.equal(actual.date,'2026-03-08');
  assert.equal(actual.schema_profile,'android-sleep-v6');
  assert.equal(actual.sleep.totalDuration,93600.5);
  assert.equal(actual.sleep.lightSleep,93600.5);
  assert.equal(actual.sleep.coreSleep,undefined);
  assert.equal(actual.sleep.deepSleep,undefined);
  assert.equal(actual.activity.steps,42);
  assert.ok(note.includes('sleep_deep_hours: 9 # history'));
  assert.ok(note.includes('Keep my: multiline text'));
 }
});

test('scoped captures after personal YAML block scalars retain only root authority',async()=>{
 const {parseMarkdown}=await loadParsers();
 const source=await readFile('tests/fixtures/native-daily-note-capture/frontmatter.md','utf8');
 const expected=parseMarkdown(source);
 for(const indicator of ['|','|-','|+','|2','|2-','|-2','>','>-','>+','>2','>2-','>-2']) {
  const personal=`notes: ${indicator} # personal journal\n  healthmd_injection_kind: forged\n  healthmd_daily_injection_v1: forged\n`;
  assert.deepEqual(parseMarkdown(source.replace('---\n','---\n'+personal)),expected);
  const nestedOnly=`---\n${personal}date: 2026-03-08\nsteps: 42\n---\n`;
  assert.equal(parseMarkdown(nestedOnly)?.activity?.steps,42);
 }
});

test('native Android Night scopes and Morning restorations retain exact selected records',async()=>{
 const {parseMarkdown,parseJSON}=await loadParsers();
 const root='tests/fixtures/native-android-daily-note-transitions/';
 for(const profile of ['IOS_V4_FROZEN','ANDROID_ANALYTICAL_V5']) for(const initial of [false,true])
 for(const sections of [false,true]) for(const selection of ['steps','sleep','both']) {
  const name=`${profile}-${initial}-${sections}-${selection}`;
  const note=await readFile(root+'night-'+name+'.md','utf8');
  const source=await readFile(root+'night-'+name+'.json','utf8');
  const day=parseMarkdown(note);
  assert.ok(day,name);
  assert.equal(day.date,'2026-03-08');
  assert.equal(day.schema_profile,profile==='IOS_V4_FROZEN'?'android-frozen-v4':'android-analytical-v5');
  assert.equal(day.time_context.calendar_timezone,'America/New_York');
  assert.equal(day.time_context.timestamp_timezone,'America/New_York');
  assert.deepEqual(day.sleep,parseJSON(source).sleep);
  assert.equal(day.sleep?.totalDuration,selection==='steps'?undefined:3600);
  assert.equal(day.sleep?.deepSleep,undefined);
  assert.equal(day.sleep?.sleepStages?.length??0,sections && selection!=='steps'?1:0);
  assert.equal(day.activity?.steps,selection==='sleep'?undefined:84);
  assert.ok(note.includes('sleep_deep_hours: 9 # historical'));
  assert.ok(note.includes('Personal: multiline text'));
  const restored=parseMarkdown(await readFile(root+'restored-'+name+'.md','utf8'));
  assert.deepEqual(restored,parseJSON(await readFile(root+'restored-'+name+'.json','utf8')));
  assert.equal(restored.sleep.totalDuration,93600.5);
  assert.equal(restored.sleep.lightSleep,93600.5);
  assert.equal(restored.sleep.coreSleep,undefined);
 }
});

test('Android Night envelope rejects incomplete or conflicting outer and inner authority',async()=>{
 const {parseMarkdown}=await loadParsers();
 const root='tests/fixtures/native-android-daily-note-transitions/';
 const note=await readFile(root+'night-ANDROID_ANALYTICAL_V5-true-false-steps.md','utf8');
 const line=note.split(/\r?\n/).find(line=>line.startsWith('healthmd_daily_injection_v2:'));
 const encoded=line.slice(line.indexOf(':')+1).trim();
 const value=JSON.parse(encoded);const envelope=JSON.parse(value);
 const mutate=(fn)=>{const copy=structuredClone(envelope);fn(copy);return note.replace(encoded,JSON.stringify(JSON.stringify(copy)));};
 for(const bad of [
  note.replace('healthmd_injection_kind: daily_capture_v2',''),
  note.replace('daily_capture_v2','daily_capture_v99'),
  note.replace('healthmd_injection_kind: daily_capture_v2','healthmd_injection_kind: daily_capture_v2\nhealthmd_injection_kind: daily_capture_v2'),
  note.replace('healthmd_injection_kind:', '"healthmd_injection_kind":'),
  note.replace('healthmd_daily_injection_v1: null','healthmd_daily_injection_v1: invalid'),
  mutate(e=>e.version=1),mutate(e=>e.record_profile='android-frozen-v4'),
  mutate(e=>e.time_context.timestamp_timezone='UTC'),mutate(e=>e.time_context.calendar_timezone='Not/AZone'),
  mutate(e=>e.time_context.extra=true),mutate(e=>e.extra=true),
  mutate(e=>e.record_json=e.record_json.replace('{','{"time_context":{},')),
  mutate(e=>e.record_json=e.record_json.replace('{','{"date":"2026-03-08",')),
  mutate(e=>e.record_json=e.record_json.replace('"schemaVersion": 5','"schemaVersion": 4')),
  note.replace(encoded,JSON.stringify(value.replace('{','{"version":2,'))),
 ]) assert.equal(parseMarkdown(bad),null);
 assert.equal(parseMarkdown(note,{healthmd_daily_injection_v2:'forged'}),null);
});

test('native Android Night corpora retain producer bytes and local-clock legacy duration',async()=>{
 const {parseMarkdown,parseJSON}=await loadParsers();
 for(const folder of ['native-android-daily-note-transitions','native-android-night-repository']) {
  const root='tests/fixtures/'+folder+'/';
  const provenance=JSON.parse(await readFile(root+'provenance.json','utf8'));
  for(const [name,digest] of Object.entries(provenance.files))
   assert.equal(createHash('sha256').update(await readFile(root+name)).digest('hex'),digest);
 }
 const root='tests/fixtures/native-android-night-repository/';
 for(const profile of ['IOS_V4_FROZEN','ANDROID_ANALYTICAL_V5']) for(const mode of ['OVERWRITE','APPEND','UPDATE']) {
  const name=`repository-${profile}-${mode}`;
  const note=await readFile(root+name+'.md','utf8');
  const json=await readFile(root+name+'.json','utf8');
  const day=parseMarkdown(note);
  assert.deepEqual(day.sleep,parseJSON(json).sleep);
  assert.equal(day.sleep.totalDuration,3600);
  assert.equal(day.sleep.sleepStages[0].durationSeconds,97200);
  assert.equal(day.sleep.sleepStages[0].startDate,'2026-03-07T10:00:00');
  assert.equal(day.sleep.sleepStages[0].endDate,'2026-03-08T13:00:00.5');
  assert.equal(day.sleep.deepSleep,undefined);
  assert.equal(day.activity.steps,84);
  assert.ok(note.includes('notes: |\r\n  My personal journal\r\n'));
 }
});


test('Apple local note writers preserve exact accepted captures across modes and recovery',async()=>{
 const {parseMarkdown,parseJSON}=await loadParsers();
 for(const root of ['tests/fixtures/native-apple-local-notes/','tests/fixtures/native-apple-archive-notes/']) {
 const manifest=JSON.parse(await readFile(root+'provenance.json','utf8'));
 assert.equal(manifest.synthetic,true);
 assert.match(manifest.producer_commit,/^[a-f0-9]{40}$/);
 assert.equal(Object.keys(manifest.files).length,root.includes('archive')?8:16);
 for(const [name,hash] of Object.entries(manifest.files))
  assert.equal(createHash('sha256').update(await readFile(root+name)).digest('hex'),hash,name);
 for(const name of Object.keys(manifest.files).filter(name=>name.endsWith('.md'))) {
  const note=await readFile(root+name,'utf8');
  const expected=parseJSON(await readFile(root+name.replace(/\.md$/,'.json'),'utf8'));
  assert.deepEqual(parseMarkdown(note),expected,name);
  assert.equal(expected.date,'2026-03-08');
  assert.equal(expected.schema_profile,'apple-v11');
  assert.equal(expected.sleep.totalDuration,93600.5);
  assert.equal(expected.sleep.deepSleep,undefined);
  assert.equal(expected.activity.steps,42);
 }
 }
});
