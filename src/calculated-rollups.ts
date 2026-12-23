import { HEALTHMD_ROLLUP_SCHEMA, isUnitMap, type ParsedHealthMetricDataDictionary } from "./healthmd-schema";
import { ROLLUP_RULE_GROUPS } from "./rollup-rules";
import type { HealthDay, HealthMetricScalar, HealthRollupMetric, HealthRollupPeriod, HealthRollupSummary, WorkoutEntry } from "./types";
import { workoutDistanceMeters } from "./workout-utils";

type CalendarPeriod = Exclude<HealthRollupPeriod, "range">;

interface RollupRule {
	primary: string;
	statistics: string[];
	notes?: string;
	displayName?: string;
	category?: string;
	unit?: string;
}

interface DailyValue {
	raw: HealthMetricScalar;
	number?: number;
	weight: number;
}

interface PeriodWindow {
	id: string;
	start: string;
	end: string;
	days: number;
}

const DAY_MS = 86_400_000;
const PERIODS: CalendarPeriod[] = ["weekly", "monthly", "yearly"];
const SUPPORTED_RULES = new Set(["sum", "average", "weighted_average", "minimum", "maximum", "latest", "union", "histogram", "time_of_day"]);

const BUILTIN_RULES = new Map<string, RollupRule>();
for (const { primary, statistics, notes, metrics } of ROLLUP_RULE_GROUPS) {
	for (const [key, displayName, category, unit] of metrics) {
		BUILTIN_RULES.set(key, { primary, statistics, notes, displayName, category, unit: unit || undefined });
	}
}
// Android's name for the stage that Apple exports as core sleep.
const coreSleep = BUILTIN_RULES.get("sleep_core_hours");
if (coreSleep) BUILTIN_RULES.set("sleep_light_hours", { ...coreSleep, displayName: "Light Sleep" });

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The vault's dictionary supplies labels, and rules only for unknown metrics: older ones sum workout maximums. */
function rulesFor(dictionary?: ParsedHealthMetricDataDictionary): Map<string, RollupRule> {
	const rules = new Map(BUILTIN_RULES);
	for (const entry of dictionary?.entries ?? []) {
		const builtin = BUILTIN_RULES.get(entry.canonicalKey);
		const labels = {
			displayName: entry.displayName ?? builtin?.displayName,
			category: entry.category ?? builtin?.category,
			unit: entry.unit || builtin?.unit,
		};
		if (builtin) {
			rules.set(entry.canonicalKey, { ...builtin, ...labels });
			continue;
		}
		if (!isRecord(entry.rollup)) continue;
		const { primary, statistics, notes } = entry.rollup;
		if (typeof primary !== "string" || !SUPPORTED_RULES.has(primary)) continue;
		rules.set(entry.canonicalKey, {
			...labels,
			primary,
			statistics: Array.isArray(statistics) ? statistics.filter((name): name is string => typeof name === "string") : [],
			notes: typeof notes === "string" ? notes : undefined,
		});
	}
	return rules;
}

function isoDate(ms: number): string {
	return new Date(ms).toISOString().slice(0, 10);
}

/** Calendar windows match the app: ISO weeks, calendar months and calendar years. */
function windowFor(date: string, period: CalendarPeriod): PeriodWindow | undefined {
	const ms = /^\d{4}-\d{2}-\d{2}$/.test(date) ? Date.parse(`${date}T00:00:00Z`) : NaN;
	if (Number.isNaN(ms) || isoDate(ms) !== date) return undefined;
	const year = Number(date.slice(0, 4));
	let id: string;
	let start: number;
	let next: number;
	if (period === "weekly") {
		start = ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY_MS;
		next = start + 7 * DAY_MS;
		const weekYear = isoDate(start + 3 * DAY_MS).slice(0, 4);
		const week = Math.floor((start + 3 * DAY_MS - Date.parse(`${weekYear}-01-01T00:00:00Z`)) / (7 * DAY_MS)) + 1;
		id = `${weekYear}-W${String(week).padStart(2, "0")}`;
	} else if (period === "monthly") {
		const month = Number(date.slice(5, 7));
		start = Date.UTC(year, month - 1, 1);
		next = Date.UTC(year, month, 1);
		id = date.slice(0, 7);
	} else {
		start = Date.UTC(year, 0, 1);
		next = Date.UTC(year + 1, 0, 1);
		id = date.slice(0, 4);
	}
	return { id, start: isoDate(start), end: isoDate(next - DAY_MS), days: Math.round((next - start) / DAY_MS) };
}

function isNumber(value: unknown): value is number {
	return typeof value === "number" && Number.isFinite(value);
}

/** Daily JSON lists workouts without the totals that the app writes to the other formats. */
export function workoutMetrics(workouts: WorkoutEntry[] | undefined): Record<string, number> {
	const result: Record<string, number> = {};
	if (!workouts?.length) return result;
	const values = (field: string, sport?: string): Array<{ value: number; weight: number }> => workouts.flatMap((workout) => {
		const value = (workout as unknown as Record<string, unknown>)[field];
		return isNumber(value) && (!sport || workout.type.toLowerCase() === sport) ? [{ value, weight: workout.duration }] : [];
	});
	const total = (field: string): number => values(field).reduce((sum, item) => sum + item.value, 0);
	const average = (key: string, field: string, sport?: string): void => {
		const items = values(field, sport);
		const weight = items.reduce((sum, item) => sum + item.weight, 0);
		if (weight > 0) result[key] = items.reduce((sum, item) => sum + item.value * item.weight, 0) / weight;
	};
	const extreme = (key: string, field: string, pick: (...items: number[]) => number): void => {
		const items = values(field);
		if (items.length) result[key] = pick(...items.map((item) => item.value));
	};
	result.workout_count = workouts.length;
	result.workout_minutes = Math.floor(total("duration") / 60);
	const calories = total("calories");
	if (calories > 0) result.workout_calories = Math.floor(calories);
	const meters = workouts.reduce((sum, workout) => sum + (workoutDistanceMeters(workout) ?? 0), 0);
	if (meters > 0) {
		result.workout_distance_km = meters / 1000;
		result.workout_distance_mi = meters / 1609.344;
	}
	average("workout_avg_heart_rate", "avgHeartRate");
	extreme("workout_max_heart_rate", "maxHeartRate", Math.max);
	extreme("workout_min_heart_rate", "minHeartRate", Math.min);
	average("workout_running_cadence", "avgRunningCadence", "running");
	average("workout_running_stride_length", "avgStrideLength", "running");
	average("workout_running_ground_contact", "avgGroundContactTime", "running");
	average("workout_running_vertical_oscillation", "avgVerticalOscillation", "running");
	average("workout_cycling_cadence", "avgCyclingCadence", "cycling");
	average("workout_avg_power", "avgPower");
	extreme("workout_max_power", "maxPower", Math.max);
	return result;
}

function numeric(value: HealthMetricScalar): number | undefined {
	if (typeof value === "boolean") return undefined;
	const text = typeof value === "string" ? value.trim().replace(/%$/, "").replace(/,/g, "") : value;
	const parsed = text === "" ? NaN : Number(text);
	return Number.isFinite(parsed) ? parsed : undefined;
}

function round(value: number): number {
	return Math.round(value * 100) / 100;
}

function minutesOf(value: HealthMetricScalar): number | undefined {
	const match = /^(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]m)?$/i.exec(String(value).trim());
	if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return undefined;
	let hour = Number(match[1]);
	if (match[3]) hour = (hour % 12) + (match[3].toLowerCase() === "pm" ? 12 : 0);
	return hour * 60 + Number(match[2]);
}

function clock(minutes: number): string {
	const value = Math.round(minutes) % 1440;
	return `${String(Math.floor(value / 60)).padStart(2, "0")}:${String(value % 60).padStart(2, "0")}`;
}

/** Start the clock after the longest empty stretch, so 23:30 and 00:30 average to midnight rather than noon. */
function timeStatistics(times: number[]): Record<string, string> {
	const sorted = [...times].sort((a, b) => a - b);
	let first = 0;
	let longest = sorted[0] + 1440 - sorted[sorted.length - 1];
	for (let index = 1; index < sorted.length; index++) {
		const gap = sorted[index] - sorted[index - 1];
		if (gap > longest) {
			longest = gap;
			first = index;
		}
	}
	const ordered = [...sorted.slice(first), ...sorted.slice(0, first).map((value) => value + 1440)];
	return {
		earliest_time: clock(ordered[0]),
		latest_time: clock(ordered[ordered.length - 1]),
		average_time_of_day: clock(ordered.reduce((sum, value) => sum + value, 0) / ordered.length),
	};
}

function valueCounts(items: string[]): string {
	const counts = new Map<string, number>();
	for (const item of items) counts.set(item, (counts.get(item) ?? 0) + 1);
	return [...counts].sort(([a], [b]) => (a < b ? -1 : 1)).map(([item, count]) => `${item}: ${count}`).join(", ");
}

/** Apply one app rule to the daily values of a period, given oldest first. */
function summarize(key: string, rule: RollupRule, values: DailyValue[], unit: string | undefined): HealthRollupMetric {
	const latest = values[values.length - 1].raw;
	const numbers = values.flatMap((value) => value.number === undefined ? [] : [{ value: value.number, weight: value.weight }]);
	const available: Record<string, HealthMetricScalar> = { latest: typeof latest === "number" ? round(latest) : latest };
	let primary: HealthMetricScalar = available.latest;
	let daysCounted = values.length;

	if (rule.primary === "time_of_day") {
		const times = values.map((value) => minutesOf(value.raw)).filter(isNumber);
		if (times.length) {
			Object.assign(available, timeStatistics(times));
			primary = available.average_time_of_day;
			daysCounted = times.length;
		}
	} else if (rule.primary === "histogram") {
		available.value_counts = valueCounts(values.map((value) => String(value.raw)));
	} else if (rule.primary === "union") {
		const items = values.flatMap((value) => String(value.raw).replace(/^\[|\]$/g, "").split(",")
			.map((item) => item.trim().replace(/^["']+|["']+$/g, "")).filter(Boolean));
		available.union = `[${[...new Set(items)].sort().join(", ")}]`;
		available.value_counts = valueCounts(items);
		primary = available.union;
	} else if (numbers.length) {
		const sum = numbers.reduce((total, item) => total + item.value, 0);
		const weight = numbers.reduce((total, item) => total + item.weight, 0);
		const average = sum / numbers.length;
		const minimum = Math.min(...numbers.map((item) => item.value));
		const maximum = Math.max(...numbers.map((item) => item.value));
		const weighted = weight > 0 ? numbers.reduce((total, item) => total + item.value * item.weight, 0) / weight : average;
		Object.assign(available, {
			sum: round(sum),
			daily_average: round(average),
			average_of_daily_values: round(average),
			minimum: round(minimum),
			minimum_daily_value: round(minimum),
			maximum: round(maximum),
			maximum_daily_value: round(maximum),
			weighted_average: round(weighted),
		});
		if (rule.primary !== "latest") {
			daysCounted = numbers.length;
			available.latest = round(numbers[numbers.length - 1].value);
			primary = rule.primary === "average" ? round(average) : available[rule.primary];
		}
	}

	available.days_counted = daysCounted;
	return {
		key,
		canonicalKey: key,
		category: rule.category,
		displayName: rule.displayName,
		primaryValue: primary,
		value: primary,
		unit,
		rule: rule.primary,
		daysCounted,
		statistics: Object.fromEntries(rule.statistics.flatMap((name) => available[name] === undefined ? [] : [[name, available[name]]])),
		notes: rule.notes,
	};
}

function sleepMode(day: HealthDay): string | undefined {
	return day.sleep ? (day.timeContext ?? day.time_context)?.sleep_day_attribution ?? "night_begins" : undefined;
}

/** Build weekly, monthly and yearly roll-ups from daily files with the app's per-metric rules. */
export function calculateRollups(days: HealthDay[], dictionary?: ParsedHealthMetricDataDictionary): HealthRollupSummary[] {
	const rules = rulesFor(dictionary);
	const inputs = [...days].sort((a, b) => a.date.localeCompare(b.date)).map((day) => {
		const metrics: Record<string, HealthMetricScalar> = { ...workoutMetrics(day.workouts), ...day.canonicalMetrics };
		return { day, metrics, weight: Math.max(0, numeric(metrics.workout_minutes ?? 1) ?? 1), units: isUnitMap(day.units) ? day.units : {} };
	});
	const result: HealthRollupSummary[] = [];
	for (const period of PERIODS) {
		const groups = new Map<string, { span: PeriodWindow; inputs: typeof inputs }>();
		for (const input of inputs) {
			const span = windowFor(input.day.date, period);
			if (!span) continue;
			const group = groups.get(span.id) ?? { span, inputs: [] };
			group.inputs.push(input);
			groups.set(span.id, group);
		}
		for (const { span, inputs: members } of groups.values()) {
			// The two sleep modes assign nights to different dates, so their totals cannot be added.
			const mixedSleep = new Set(members.map((input) => sleepMode(input.day)).filter(Boolean)).size > 1;
			const metrics: Record<string, HealthRollupMetric> = {};
			for (const key of new Set(members.flatMap((input) => Object.keys(input.metrics)))) {
				const rule = rules.get(key);
				if (!rule || (mixedSleep && key.startsWith("sleep_"))) continue;
				const present = members.filter((input) => input.metrics[key] !== undefined);
				const units = new Set(present.flatMap((input) => input.units[key] ? [input.units[key]] : []));
				if (units.size > 1) continue;
				metrics[key] = summarize(key, rule, present.map((input) => ({
					raw: input.metrics[key], number: numeric(input.metrics[key]), weight: input.weight,
				})), [...units][0] ?? rule.unit);
			}
			if (!Object.keys(metrics).length) continue;
			const coverage = members.length / span.days * 100;
			result.push({
				type: "health_rollup",
				schema: HEALTHMD_ROLLUP_SCHEMA,
				calculated: true,
				note: mixedSleep ? "Sleep is left out because the sleep day setting changed during this period." : undefined,
				rollupPeriod: period,
				rollup_period: period,
				periodId: span.id,
				period_id: span.id,
				startDate: span.start,
				start_date: span.start,
				endDate: span.end,
				end_date: span.end,
				daysExpected: span.days,
				days_expected: span.days,
				daysCounted: members.length,
				days_counted: members.length,
				coveragePercent: coverage,
				coverage_percent: coverage,
				metrics,
			});
		}
	}
	return result;
}

/** Keep exported summaries, except calendar ones written before all of the period's daily files existed. */
export function withCalculatedRollups(exported: HealthRollupSummary[], calculated: HealthRollupSummary[]): HealthRollupSummary[] {
	const id = (rollup: HealthRollupSummary): string => `${rollup.rollupPeriod}|${rollup.periodId}`;
	const byId = new Map(exported.map((rollup) => [id(rollup), rollup]));
	for (const rollup of calculated) {
		const existing = byId.get(id(rollup));
		const covered = existing?.daysCounted ?? existing?.days_counted;
		if (!existing || (covered !== undefined && (rollup.daysCounted ?? 0) > covered)) byId.set(id(rollup), rollup);
	}
	return [...byId.values()];
}
