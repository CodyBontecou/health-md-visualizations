import { isBlankCsvRecord, iterateCsvRecords } from "./csv-utils";
import { parseJsonObjectExcluding } from "./json-utils";

export const HEALTHMD_DATA_DICTIONARY_FILENAME = "_healthmd_data_dictionary.json";
export const HEALTHMD_HEALTH_DATA_SCHEMA = "healthmd.health_data";
export const HEALTHMD_ROLLUP_SCHEMA = "healthmd.rollup_summary";
export const HEALTHMD_RECORD_ARCHIVE_SCHEMA = "healthmd.healthkit_records";
/** Latest Health.md daily export schema supported by this plugin. */
export const SUPPORTED_HEALTHMD_SCHEMA_VERSION = 13;
/** Latest Health.md roll-up summary schema supported by this plugin. */
export const SUPPORTED_HEALTHMD_ROLLUP_SCHEMA_VERSION = 11;
/** The source-record archive advances independently from the daily schema. */
export const SUPPORTED_HEALTHMD_RECORD_ARCHIVE_VERSION = 1;

/**
 * Daily versions are profiles, not steps: v13 is the v8 layout plus workout effort scores, v11 is Morning ends.
 * v9 is reserved and v12 (per-category detail samples) is read best-effort.
 */
export function isSupportedHealthMdSchemaVersion(version: number): boolean {
	return version <= SUPPORTED_HEALTHMD_SCHEMA_VERSION && version !== 9 && version !== 12;
}

/** Versions whose capture metadata means the same: Health.md writes daily notes as v8 beside v13 files. */
export function captureContractOf(version: number): number {
	return version === 13 ? 8 : version;
}

export type HealthMdDataFormat = "json" | "csv" | "markdown" | "bases" | "unknown";

export type HealthMdSchemaKind =
	| "legacy-health-day"
	| "health-data"
	| "rollup-summary"
	| "data-dictionary"
	| "unknown";

export interface DetectedSchema {
	kind: HealthMdSchemaKind;
	version: number;
	format: HealthMdDataFormat;
	schema?: string;
	isFutureVersion?: boolean;
	reason?: string;
}

export interface HealthMdUnitMap {
	[key: string]: string;
}

export interface HealthMetricDataDictionaryEntry {
	key?: unknown;
	canonicalKey?: unknown;
	displayName?: unknown;
	category?: unknown;
	metricId?: unknown;
	metricType?: unknown;
	unit?: unknown;
	aggregation?: unknown;
	dailyAggregation?: unknown;
	healthKitAggregation?: unknown;
	rollup?: unknown;
	schemaVersion?: unknown;
}

export interface NormalizedHealthMetricDataDictionaryEntry {
	key: string;
	canonicalKey: string;
	displayName?: string;
	category?: string;
	metricId?: string;
	metricType?: string;
	unit?: string;
	dailyAggregation?: string;
	healthKitAggregation?: string;
	rollup?: unknown;
	schemaVersion?: number;
}

export interface ParsedHealthMetricDataDictionary {
	entries: NormalizedHealthMetricDataDictionaryEntry[];
	aliases: FrontmatterAliasMap;
	unitsByCanonicalKey: Record<string, string>;
	dailyAggregationByCanonicalKey: Record<string, string>;
	healthKitAggregationByCanonicalKey: Record<string, string>;
	rollupByCanonicalKey: Record<string, unknown>;
	schemaVersion: number;
}

export type FrontmatterAliasMap = Record<string, string>;

export function schemaVersionOf(value: {
	schemaVersion?: unknown;
	schema_version?: unknown;
}): number {
	const raw = value.schemaVersion ?? value.schema_version;
	if (typeof raw === "number" && Number.isFinite(raw)) return raw;
	if (typeof raw === "string") {
		const parsed = Number(raw);
		if (Number.isFinite(parsed)) return parsed;
	}
	return 0;
}

export function isUnitMap(value: unknown): value is HealthMdUnitMap {
	return (
		typeof value === "object" &&
		value !== null &&
		!Array.isArray(value) &&
		Object.values(value as Record<string, unknown>).every((item) => typeof item === "string")
	);
}

export function isHealthMetricDataDictionaryValue(value: unknown): boolean {
	if (!Array.isArray(value)) return false;
	return value.some((entry) => {
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) return false;
		const record = entry as HealthMetricDataDictionaryEntry;
		return typeof record.key === "string" && typeof record.canonicalKey === "string";
	});
}

function detectKnownSchema(format: HealthMdDataFormat, schema: string | undefined, version: number): DetectedSchema {
	if (schema === HEALTHMD_HEALTH_DATA_SCHEMA) {
		return {
			kind: "health-data",
			version,
			format,
			schema,
			isFutureVersion: !isSupportedHealthMdSchemaVersion(version),
		};
	}
	if (schema === HEALTHMD_ROLLUP_SCHEMA) {
		return {
			kind: "rollup-summary",
			version,
			format,
			schema,
			isFutureVersion: version > SUPPORTED_HEALTHMD_ROLLUP_SCHEMA_VERSION,
		};
	}
	return {
		kind: "unknown",
		version,
		format,
		schema,
		reason: schema ? `Unsupported Health.md schema: ${schema}` : "No recognizable Health.md schema metadata",
	};
}

export function detectJsonSchema(contentOrValue: unknown): DetectedSchema {
	try {
		let parsed: unknown = contentOrValue;
		if (typeof contentOrValue === "string") {
			const trimmed = contentOrValue.trimStart();
			parsed = trimmed.startsWith("{")
				? parseJsonObjectExcluding(contentOrValue, new Set(["healthkit_record_archive"]))?.record
				: JSON.parse(contentOrValue) as unknown;
		}
		if (isHealthMetricDataDictionaryValue(parsed)) {
			return { kind: "data-dictionary", version: schemaVersionOfDictionaryValue(parsed), format: "json" };
		}
		if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
			return { kind: "unknown", version: 0, format: "json", reason: "JSON root is not an object" };
		}

		const record = parsed as Record<string, unknown>;
		const schema = typeof record.schema === "string" ? record.schema : undefined;
		const version = schemaVersionOf(record);
		if (schema) return detectKnownSchema("json", schema, version);

		if (record.type === "health-data" && typeof record.date === "string") {
			return { kind: "legacy-health-day", version: 0, format: "json" };
		}
		if (record.type === "health_rollup") {
			return { kind: "rollup-summary", version, format: "json", schema: HEALTHMD_ROLLUP_SCHEMA };
		}
		return { kind: "unknown", version, format: "json", reason: "JSON is not a Health.md daily export" };
	} catch {
		return { kind: "unknown", version: 0, format: "json", reason: "Invalid JSON" };
	}
}

export function detectFrontmatterSchema(frontmatter: Record<string, unknown> | undefined): DetectedSchema {
	if (!frontmatter) {
		return { kind: "unknown", version: 0, format: "markdown", reason: "No frontmatter" };
	}
	const schema = stringValue(frontmatter.schema ?? frontmatter.Schema);
	const version = schemaVersionOf({
		schemaVersion: frontmatter.schemaVersion,
		schema_version: frontmatter.schema_version,
	});
	if (schema) return detectKnownSchema("markdown", schema, version);

	const type = stringValue(frontmatter.type ?? frontmatter.Type);
	if (type === "health-data" || type === "health_data") {
		return { kind: "legacy-health-day", version: 0, format: "markdown" };
	}
	if (type === "health_rollup") {
		return { kind: "rollup-summary", version, format: "markdown", schema: HEALTHMD_ROLLUP_SCHEMA };
	}
	if (frontmatter.date !== undefined || frontmatter.Date !== undefined || frontmatter.day !== undefined || frontmatter.Day !== undefined) {
		return { kind: "legacy-health-day", version: 0, format: "markdown" };
	}
	return { kind: "unknown", version, format: "markdown", reason: "Frontmatter is not a Health.md daily export" };
}

export function detectCsvSchema(content: string): DetectedSchema {
	const records = iterateCsvRecords(content);
	let first = records.next();
	while (!first.done && isBlankCsvRecord(first.value)) first = records.next();
	if (first.done) return { kind: "unknown", version: 0, format: "csv", reason: "Empty CSV" };

	const header = first.value.map(normalizeCsvLabel);
	const periodIndex = header.indexOf("period");
	const periodIdIndex = header.indexOf("period id");
	if (periodIndex >= 0 && periodIdIndex >= 0) {
		const schemaIndex = header.indexOf("schema");
		const schemaVersionIndex = header.indexOf("schema version");
		let firstDataRow = records.next();
		while (!firstDataRow.done && isBlankCsvRecord(firstDataRow.value)) firstDataRow = records.next();
		const schema = !firstDataRow.done && schemaIndex >= 0
			? firstDataRow.value[schemaIndex]?.trim() || undefined
			: undefined;
		const parsedVersion = !firstDataRow.done && schemaVersionIndex >= 0
			? Number(firstDataRow.value[schemaVersionIndex])
			: 0;
		const version = Number.isFinite(parsedVersion) ? parsedVersion : 0;
		if (version === 9 && schema !== HEALTHMD_ROLLUP_SCHEMA) {
			return {
				kind: "unknown",
				version,
				format: "csv",
				schema,
				reason: "Health.md roll-up CSV v9 requires Schema healthmd.rollup_summary",
			};
		}
		// Historical roll-up CSVs may be structural and unversioned, without a
		// Schema column. Preserve that explicit legacy detection behavior.
		return detectKnownSchema("csv", schema ?? HEALTHMD_ROLLUP_SCHEMA, version);
	}
	if (header[0] !== "date" || header[1] !== "category" || header[2] !== "metric" || header[3] !== "value" || header[4] !== "unit") {
		return { kind: "unknown", version: 0, format: "csv", reason: "CSV header is not a Health.md daily export" };
	}

	let schema: string | undefined;
	let version = 0;
	let inspected = 0;
	for (const parts of records) {
		if (isBlankCsvRecord(parts)) continue;
		if (++inspected > 40) break;
		if (normalizeCsvLabel(parts[1] ?? "") !== "metadata") continue;
		const metric = normalizeCsvLabel(parts[2] ?? "");
		const value = (parts[3] ?? "").trim();
		if (metric === "schema") schema = value;
		else if (metric === "schema version" || metric === "schema_version") {
			const parsed = Number(value);
			if (Number.isFinite(parsed)) version = parsed;
		}
	}

	if (schema) return detectKnownSchema("csv", schema, version);
	return { kind: "legacy-health-day", version: 0, format: "csv" };
}

export function parseHealthMetricDataDictionaryDetails(content: string): ParsedHealthMetricDataDictionary {
	const empty: ParsedHealthMetricDataDictionary = {
		entries: [],
		aliases: {},
		unitsByCanonicalKey: {},
		dailyAggregationByCanonicalKey: {},
		healthKitAggregationByCanonicalKey: {},
		rollupByCanonicalKey: {},
		schemaVersion: 0,
	};

	try {
		const parsed = JSON.parse(content) as unknown;
		if (!Array.isArray(parsed)) return empty;

		const result: ParsedHealthMetricDataDictionary = {
			entries: [],
			aliases: {},
			unitsByCanonicalKey: {},
			dailyAggregationByCanonicalKey: {},
			healthKitAggregationByCanonicalKey: {},
			rollupByCanonicalKey: {},
			schemaVersion: schemaVersionOfDictionaryValue(parsed),
		};

		for (const entry of parsed) {
			if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
			const {
				key,
				canonicalKey,
				displayName,
				category,
				metricId,
				metricType,
				unit,
				aggregation,
				dailyAggregation,
				healthKitAggregation,
				rollup,
				schemaVersion,
			} = entry as HealthMetricDataDictionaryEntry;
			if (typeof canonicalKey !== "string" || !canonicalKey) continue;
			const exportedKey = typeof key === "string" && key ? key : canonicalKey;
			const normalizedEntry: NormalizedHealthMetricDataDictionaryEntry = {
				key: exportedKey,
				canonicalKey,
			};
			if (typeof displayName === "string") normalizedEntry.displayName = displayName;
			if (typeof category === "string") normalizedEntry.category = category;
			if (typeof metricId === "string") normalizedEntry.metricId = metricId;
			if (typeof metricType === "string") normalizedEntry.metricType = metricType;
			if (typeof unit === "string") normalizedEntry.unit = unit;
			const aggregationValue = dailyAggregation ?? aggregation;
			if (typeof aggregationValue === "string") normalizedEntry.dailyAggregation = aggregationValue;
			if (typeof healthKitAggregation === "string") normalizedEntry.healthKitAggregation = healthKitAggregation;
			if (rollup !== undefined) normalizedEntry.rollup = rollup;
			const entrySchemaVersion = schemaVersionOf({ schemaVersion });
			if (entrySchemaVersion > 0) normalizedEntry.schemaVersion = entrySchemaVersion;
			result.entries.push(normalizedEntry);

			if (exportedKey !== canonicalKey) {
				result.aliases[exportedKey] = canonicalKey;
			}
			if (normalizedEntry.unit) {
				result.unitsByCanonicalKey[canonicalKey] = normalizedEntry.unit;
			}
			if (normalizedEntry.dailyAggregation) {
				result.dailyAggregationByCanonicalKey[canonicalKey] = normalizedEntry.dailyAggregation;
			}
			if (normalizedEntry.healthKitAggregation) {
				result.healthKitAggregationByCanonicalKey[canonicalKey] = normalizedEntry.healthKitAggregation;
			}
			if (rollup !== undefined) {
				result.rollupByCanonicalKey[canonicalKey] = rollup;
			}
		}
		return result;
	} catch {
		return empty;
	}
}

function schemaVersionOfDictionaryValue(value: unknown): number {
	if (!Array.isArray(value)) return 0;
	let maxVersion = 0;
	for (const entry of value) {
		if (typeof entry !== "object" || entry === null || Array.isArray(entry)) continue;
		const version = schemaVersionOf({ schemaVersion: (entry as HealthMetricDataDictionaryEntry).schemaVersion });
		if (version > maxVersion) maxVersion = version;
	}
	return maxVersion;
}

function stringValue(value: unknown): string | undefined {
	if (typeof value === "string") return value;
	if (typeof value === "number" || typeof value === "boolean") return String(value);
	return undefined;
}

function normalizeCsvLabel(value: string): string {
	return value.trim().replace(/\s+/g, " ").toLowerCase();
}
