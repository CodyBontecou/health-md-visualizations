import { nativeSourceRecordsAgree } from "./native-detail-markdown";
import { attachNativeWorkoutDetails, type NativeWorkoutDetail } from "./native-workout-details";
import { attachNativeMindfulnessDetails, type NativeMindfulnessDetail } from "./native-mindfulness-details";
import { attachNativeActivityDetails, type NativeActivityDetail } from "./native-activity-details";
import { attachNativeCorrelationDetails, type NativeCorrelationDetail } from "./native-correlation-details";
import { attachNativeQuantityDetails, type NativeQuantityDetail } from "./native-quantity-details";
import { successorSleepDetails } from "./native-sleep-details";
import { sleepAuthoritiesAgree } from "./sleep-attribution";
import { MetadataCache, Vault, TFile, TFolder } from "obsidian";
import {
	dataFolderMaxDepth,
	matchesDataFilePath,
} from "./data-folder-layout";
import {
	DetectedSchema,
	HEALTHMD_DATA_DICTIONARY_FILENAME,
	ParsedHealthMetricDataDictionary,
	SUPPORTED_HEALTHMD_RECORD_ARCHIVE_VERSION,
	SUPPORTED_HEALTHMD_ROLLUP_SCHEMA_VERSION,
	SUPPORTED_HEALTHMD_SCHEMA_VERSION,
	captureContractOf,
	isSupportedHealthMdSchemaVersion,
	detectCsvSchema,
	detectFrontmatterSchema,
	detectJsonSchema,
	parseHealthMetricDataDictionaryDetails,
	schemaVersionOf,
} from "./healthmd-schema";
import {
	HealthDay,
	HealthMdSettings,
	DataFormat,
	DataFolderGranularity,
	HealthMdCaptureSummary,
	HealthRollupMetric,
	HealthRollupSummary,
	MedicationDoseEvent,
	MedicationInventoryItem,
	WorkoutEntry,
} from "./types";
import { parseJSON, parseRouteSidecar } from "./parsers/json-parser";
import { parseCSV } from "./parsers/csv-parser";
import { parseMarkdown } from "./parsers/markdown-parser";
import { parseRollupByFormat } from "./parsers/rollup-parser";
import { mergeWhoop } from "./whoop-data";

const HEALTHMD_FORMAT_FOLDERS = new Set(["Markdown", "Bases", "JSON", "CSV"]);

export interface DataLoaderSkippedFile {
	path: string;
	reason: string;
	schema?: DetectedSchema;
}

export interface DataLoaderLoadReport {
	loadedDays: number;
	loadedRollups: number;
	rollupPeriods: string[];
	/** Daily schema versions. Roll-ups and archives advance independently. */
	schemaVersions: number[];
	rollupSchemaVersions: number[];
	archiveSchemaVersions: number[];
	captureStatuses: Record<string, number>;
	captureIssueDays: number;
	skippedFiles: DataLoaderSkippedFile[];
	warnings: string[];
	dictionaryLoaded: boolean;
	dictionaryEntries: number;
}

function emptyLoadReport(): DataLoaderLoadReport {
	return {
		loadedDays: 0,
		loadedRollups: 0,
		rollupPeriods: [],
		schemaVersions: [],
		rollupSchemaVersions: [],
		archiveSchemaVersions: [],
		captureStatuses: {},
		captureIssueDays: 0,
		skippedFiles: [],
		warnings: [],
		dictionaryLoaded: false,
		dictionaryEntries: 0,
	};
}

function detectFormat(extension: string, configFormat: DataFormat): DataFormat {
	if (configFormat !== "auto") return configFormat;
	switch (extension) {
		case "json":
			return "json";
		case "csv":
			return "csv";
		case "md":
			return "markdown"; // works for both markdown and bases (same parser)
		default:
			return "json";
	}
}

export class DataLoader {
	private cache: HealthDay[] | null = null;
	private loadPromise: Promise<HealthDay[]> | null = null;
	private loadGeneration = 0;
	private rollupCache: HealthRollupSummary[] = [];
	private dataDictionary: ParsedHealthMetricDataDictionary | null = null;
	private lastLoad = 0;
	private TTL = 30_000;
	private lastReport: DataLoaderLoadReport = emptyLoadReport();

	constructor(
		private vault: Vault,
		private settings: HealthMdSettings,
		private metadataCache?: MetadataCache
	) {}

	async load(): Promise<HealthDay[]> {
		if (this.cache && Date.now() - this.lastLoad < this.TTL) {
			return this.cache;
		}
		if (this.loadPromise) {
			return this.loadPromise;
		}

		const generation = this.loadGeneration;
		this.loadPromise = this.loadFresh(generation);
		try {
			return await this.loadPromise;
		} finally {
			if (this.loadGeneration === generation) this.loadPromise = null;
		}
	}

	private async loadFresh(generation: number): Promise<HealthDay[]> {
		const pattern = this.settings.filePattern || "*";
		const files = this.getDataFiles(pattern);
		const rollupFiles = this.getRollupFiles(pattern);
		const dictionaryLoad = await this.loadDataDictionaryAliases([...files, ...rollupFiles]);
		const frontmatterAliases = dictionaryLoad.dictionary.aliases;
		const dictionaryUnits = dictionaryLoad.dictionary.unitsByCanonicalKey;
		const dataDictionary = dictionaryLoad.loaded ? dictionaryLoad.dictionary : null;
		const report = emptyLoadReport();
		report.dictionaryLoaded = dictionaryLoad.loaded;
		report.dictionaryEntries = dictionaryLoad.dictionary.entries.length;
		report.warnings.push(...dictionaryLoad.warnings);

		const days: HealthDay[] = [];
		const rollups: HealthRollupSummary[] = [];
		const schemaVersions = new Set<number>();
		const rollupSchemaVersions = new Set<number>();
		for (const file of files) {
			if (file.name === HEALTHMD_DATA_DICTIONARY_FILENAME) {
				report.skippedFiles.push({
					path: file.path,
					reason: "data-dictionary",
					schema: { kind: "data-dictionary", version: 0, format: "json" },
				});
				continue;
			}
			const content = await this.vault.read(file);
			const format = detectFormat(file.extension, this.settings.dataFormat);
			const cachedFrontmatter = format === "markdown" || format === "bases"
				? this.metadataCache?.getFileCache(file)?.frontmatter
				: undefined;

			try {
				const parsedDays: HealthDay[] = [];
				switch (format) {
					case "json": {
						const day = parseJSON(content);
						if (day) parsedDays.push(day);
						break;
					}
					case "csv": {
						parsedDays.push(...parseCSV(content, dictionaryLoad.dictionary));
						break;
					}
					case "markdown":
					case "bases": {
						const day = parseMarkdown(content, cachedFrontmatter, frontmatterAliases, dictionaryUnits);
						if (day) parsedDays.push(day);
						break;
					}
				}

				if (parsedDays.length) {
					for (const day of parsedDays) {
						const version = schemaVersionOf(day);
						schemaVersions.add(version);
						if (!isSupportedHealthMdSchemaVersion(version)) {
							report.warnings.push(`${file.path} uses Health.md schema v${version}; parsing best-effort with v${SUPPORTED_HEALTHMD_SCHEMA_VERSION} support.`);
						}
						days.push(withSourcePath(day, file.path));
					}
				} else {
					this.recordSkippedFile(report, file.path, format, content, cachedFrontmatter);
				}
			} catch {
				report.skippedFiles.push({
					path: file.path,
					reason: "malformed-file",
				});
			}
		}

		// Individual workout notes reference full-coordinate route sidecars via
		// `route_file`. Resolve them against each note's folder so the workout map
		// can render from Markdown-based exports.
		await this.attachRouteSidecars(days, report);

		for (const file of rollupFiles) {
			const content = await this.vault.read(file);
			const format = detectFormat(file.extension, this.settings.dataFormat);
			const cachedFrontmatter = format === "markdown" || format === "bases"
				? this.metadataCache?.getFileCache(file)?.frontmatter
				: undefined;
			try {
				const rollup = parseRollupByFormat(content, format, cachedFrontmatter);
				if (rollup) {
					const version = schemaVersionOf(rollup);
					rollupSchemaVersions.add(version);
					if (version > SUPPORTED_HEALTHMD_ROLLUP_SCHEMA_VERSION) {
						report.warnings.push(`${file.path} uses Health.md roll-up schema v${version}; parsing best-effort with v${SUPPORTED_HEALTHMD_ROLLUP_SCHEMA_VERSION} support.`);
					}
					rollups.push(withRollupSourcePath(rollup, file.path));
				} else {
					this.recordSkippedFile(report, file.path, format, content, cachedFrontmatter);
				}
			} catch {
				report.skippedFiles.push({
					path: file.path,
					reason: "malformed-rollup-file",
				});
			}
		}

		// Individual note scalars are display projections and may be rounded.
		// A matching daily artifact already carries their exact source facts.
		const dailyByDate = new Map<string, HealthDay[]>();
		for (const day of days) {
			if (day.individualEntryProjection) continue;
			dailyByDate.set(day.date, [...dailyByDate.get(day.date) ?? [], day]);
		}
		const authoritativeDays = days.filter(day => !day.individualEntryProjection
			|| !(dailyByDate.get(day.date) ?? []).some(daily => sleepAuthoritiesAgree(daily, day)));
		// Deduplicate by date (prefer the entry with more data)
		const byDate = new Map<string, HealthDay>();
		const conflictingDates = new Set<string>();
		for (const day of authoritativeDays) {
			if (conflictingDates.has(day.date)) continue;
			const existing = byDate.get(day.date);
			if (!existing) {
				byDate.set(day.date, day);
			} else {
				if (!sleepAuthoritiesAgree(existing, day)) {
					report.warnings.push(`${day.date}: conflicting sleep attribution/profile; ambiguous daily data was omitted.`);
					conflictingDates.add(day.date);
					byDate.delete(day.date);
				} else {
                    try {
                        byDate.set(day.date, mergeDays(existing, day));
                    } catch (error) {
                        if (!(error instanceof QuantitySourceConflict)) throw error;
                        report.warnings.push(`${day.date}: conflicting native source facts; ambiguous daily data was omitted.`);
                        conflictingDates.add(day.date);
                        byDate.delete(day.date);
                    }
                }
			}
		}

		const cache = Array.from(byDate.values()).sort((a, b) =>
			a.date.localeCompare(b.date)
		);
		const rollupCache = dedupeRollups(rollups, report.warnings);
		for (const day of cache) {
			const capture = day.rawCapture;
			if (!capture) continue;
			report.captureStatuses[capture.status] = (report.captureStatuses[capture.status] ?? 0) + 1;
			if (capture.archiveVersion !== undefined) {
				if (!report.archiveSchemaVersions.includes(capture.archiveVersion)) report.archiveSchemaVersions.push(capture.archiveVersion);
				if (capture.archiveVersion > SUPPORTED_HEALTHMD_RECORD_ARCHIVE_VERSION) {
					report.warnings.push(`${day.date} uses source-record archive v${capture.archiveVersion}; compact diagnostics are best-effort.`);
				}
			}
			if (capture.validationIssues?.length) {
				report.captureIssueDays++;
				report.warnings.push(...capture.validationIssues.map((issue) => `${day.date}: ${issue}`));
			}
		}
		report.archiveSchemaVersions.sort((a, b) => a - b);
		report.loadedDays = cache.length;
		report.loadedRollups = rollupCache.length;
		report.rollupPeriods = Array.from(new Set(rollupCache.map((rollup) => rollup.rollupPeriod))).sort();
		report.schemaVersions = Array.from(schemaVersions).sort((a, b) => a - b);
		report.rollupSchemaVersions = Array.from(rollupSchemaVersions).sort((a, b) => a - b);

		// An invalidate() that fired mid-scan supersedes this result: commit it
		// only when no newer generation started, so stale data is never cached.
		if (this.loadGeneration === generation) {
			this.cache = cache;
			this.rollupCache = rollupCache;
			this.dataDictionary = dataDictionary;
			this.lastReport = report;
			this.lastLoad = Date.now();
		}
		return cache;
	}

	async loadRollups(): Promise<HealthRollupSummary[]> {
		await this.load();
		return this.rollupCache;
	}

	getLastRollups(): HealthRollupSummary[] {
		return this.rollupCache;
	}

	getDataDictionary(): ParsedHealthMetricDataDictionary | null {
		return this.dataDictionary;
	}

	getLastLoadReport(): DataLoaderLoadReport {
		return this.lastReport;
	}

	getLastLoadSummary(): string {
		const report = this.lastReport;
		const versions = report.schemaVersions.length
			? report.schemaVersions.map((version) => `v${version}`).join(", ")
			: "none detected";
		const skipped = report.skippedFiles.length
			? `; skipped ${report.skippedFiles.length} non-daily/unsupported file${report.skippedFiles.length === 1 ? "" : "s"}`
			: "";
		const dictionary = report.dictionaryLoaded ? `; data dictionary loaded (${report.dictionaryEntries} entries)` : "";
		const rollupVersions = report.rollupSchemaVersions.length
			? `; roll-up schemas ${report.rollupSchemaVersions.map((version) => version ? `v${version}` : "unversioned CSV").join(", ")}`
			: "";
		const rollups = report.loadedRollups
			? `; indexed ${report.loadedRollups} roll-up${report.loadedRollups === 1 ? "" : "s"}${report.rollupPeriods.length ? ` (${report.rollupPeriods.join(", ")})` : ""}${rollupVersions}`
			: "";
		const captureStatuses = Object.entries(report.captureStatuses);
		const capture = captureStatuses.length
			? `; lossless capture ${captureStatuses.map(([status, count]) => `${status}: ${count}`).join(", ")}${report.archiveSchemaVersions.length ? ` (archive ${report.archiveSchemaVersions.map((version) => `v${version}`).join(", ")})` : ""}`
			: "";
		const warnings = report.warnings.length ? `; ${report.warnings.length} warning${report.warnings.length === 1 ? "" : "s"}` : "";
		return `Loaded ${report.loadedDays} health day${report.loadedDays === 1 ? "" : "s"} from Health.md schemas ${versions}${skipped}${dictionary}${rollups}${capture}${warnings}.`;
	}

	private async loadDataDictionaryAliases(files: TFile[]): Promise<{ dictionary: ParsedHealthMetricDataDictionary; loaded: boolean; warnings: string[] }> {
		const dictionaryFiles = new Map<string, TFile>();
		for (const file of files) {
			if (file.name === HEALTHMD_DATA_DICTIONARY_FILENAME) {
				dictionaryFiles.set(file.path, file);
			}
		}

		const rootDictionary = this.vault.getAbstractFileByPath(
			`${this.settings.dataFolder.replace(/\/+$/g, "")}/${HEALTHMD_DATA_DICTIONARY_FILENAME}`
		);
		if (rootDictionary instanceof TFile) {
			dictionaryFiles.set(rootDictionary.path, rootDictionary);
		}

		const mergedDictionary: ParsedHealthMetricDataDictionary = {
			entries: [],
			aliases: {},
			unitsByCanonicalKey: {},
			dailyAggregationByCanonicalKey: {},
			healthKitAggregationByCanonicalKey: {},
			rollupByCanonicalKey: {},
			schemaVersion: 0,
		};
		const warnings: string[] = [];
		let loaded = false;
		for (const file of dictionaryFiles.values()) {
			try {
				const dictionary = parseHealthMetricDataDictionaryDetails(await this.vault.read(file));
				mergedDictionary.entries.push(...dictionary.entries);
				Object.assign(mergedDictionary.aliases, dictionary.aliases);
				Object.assign(mergedDictionary.unitsByCanonicalKey, dictionary.unitsByCanonicalKey);
				Object.assign(mergedDictionary.dailyAggregationByCanonicalKey, dictionary.dailyAggregationByCanonicalKey);
				Object.assign(mergedDictionary.healthKitAggregationByCanonicalKey, dictionary.healthKitAggregationByCanonicalKey);
				Object.assign(mergedDictionary.rollupByCanonicalKey, dictionary.rollupByCanonicalKey);
				mergedDictionary.schemaVersion = Math.max(mergedDictionary.schemaVersion, dictionary.schemaVersion);
				if (!isSupportedHealthMdSchemaVersion(dictionary.schemaVersion)) {
					warnings.push(`${file.path} data dictionary uses Health.md schema v${dictionary.schemaVersion}; alias mapping is best-effort.`);
				}
				loaded = true;
			} catch {
				// Ignore malformed or transiently unreadable dictionary files.
			}
		}
		return { dictionary: mergedDictionary, loaded, warnings };
	}

	private recordSkippedFile(
		report: DataLoaderLoadReport,
		path: string,
		format: DataFormat,
		content: string,
		frontmatter?: Record<string, unknown>
	): void {
		const schema = this.detectSchema(format, content, frontmatter);
		let reason = "not-health-data";
		if (schema.kind === "rollup-summary") reason = "rollup-summary";
		else if (schema.kind === "data-dictionary") reason = "data-dictionary";
		else if (schema.kind === "unknown") reason = schema.reason ?? "unsupported-schema";
		report.skippedFiles.push({ path, reason, schema });
		if (schema.isFutureVersion) {
			report.warnings.push(`${path} uses future Health.md schema v${schema.version}; update the plugin if data looks incomplete.`);
		}
	}

	private detectSchema(
		format: DataFormat,
		content: string,
		frontmatter?: Record<string, unknown>
	): DetectedSchema {
		switch (format) {
			case "json":
				return detectJsonSchema(content);
			case "csv":
				return detectCsvSchema(content);
			case "markdown":
			case "bases":
				return detectFrontmatterSchema(frontmatter);
			default:
				return { kind: "unknown", version: 0, format: "unknown", reason: "Unsupported file extension" };
		}
	}

	invalidate(): void {
		// Supersede any in-flight scan so its result is never cached and later
		// callers start a fresh load instead of joining stale work.
		this.loadGeneration++;
		this.loadPromise = null;
		this.cache = null;
		this.rollupCache = [];
		this.dataDictionary = null;
	}

	private getDataFiles(pattern: string): TFile[] {
		const granularity = this.settings.dataFolderGranularity ?? "flat";
		const configuredFolder = this.vault.getAbstractFileByPath(this.settings.dataFolder);
		if (configuredFolder instanceof TFolder) {
			const files = this.getMatchingFiles(configuredFolder, pattern, granularity);
			if (files.length > 0 || this.settings.dataFolder !== "Health") {
				return files;
			}
		}

		// Cloned copies of this repository ship example data in examples/Health,
		// while the production default remains Health/ for app-generated exports.
		if (this.settings.dataFolder === "Health") {
			for (const fallbackPath of ["examples/Health", "exports/Health"]) {
				const bundledFolder = this.vault.getAbstractFileByPath(fallbackPath);
				if (bundledFolder instanceof TFolder) {
					const files = this.getMatchingFiles(bundledFolder, pattern, granularity);
					if (files.length > 0) return files;
				}
			}
		}

		return [];
	}

	private getRollupFiles(pattern: string): TFile[] {
		const roots: TFolder[] = [];
		const configuredFolder = this.vault.getAbstractFileByPath(this.settings.dataFolder);
		if (configuredFolder instanceof TFolder) roots.push(configuredFolder);
		if (this.settings.dataFolder === "Health" && roots.length === 0) {
			for (const fallbackPath of ["examples/Health", "exports/Health"]) {
				const bundledFolder = this.vault.getAbstractFileByPath(fallbackPath);
				if (bundledFolder instanceof TFolder) roots.push(bundledFolder);
			}
		}

		const files: TFile[] = [];
		for (const root of roots) {
			const rollupsFolder = this.vault.getAbstractFileByPath(`${root.path}/Rollups`);
			if (rollupsFolder instanceof TFolder) {
				this.collectRollupFiles(rollupsFolder, rollupsFolder.path, pattern, files);
			}
		}
		const byPath = new Map<string, TFile>();
		for (const file of files) byPath.set(file.path, file);
		return Array.from(byPath.values()).sort((a, b) => a.path.localeCompare(b.path));
	}

	private getMatchingFiles(
		folder: TFolder,
		pattern: string,
		granularity: DataFolderGranularity
	): TFile[] {
		const files: TFile[] = [];
		this.collectMatchingFiles(
			folder,
			folder.path,
			pattern,
			dataFolderMaxDepth(
				granularity,
				this.settings.dataFolderCustomPathTemplate
			),
			0,
			files
		);

		// Health.md can organize daily exports into first-level format folders
		// (Markdown/, Bases/, JSON/, CSV/) while keeping the data folder setting at
		// Health/. Discover those folders even when the user leaves granularity flat.
		for (const child of folder.children) {
			if (child instanceof TFolder && HEALTHMD_FORMAT_FOLDERS.has(child.name)) {
				this.collectMatchingFiles(
					child,
					folder.path,
					pattern,
					Math.max(4, dataFolderMaxDepth(granularity, this.settings.dataFolderCustomPathTemplate)),
					1,
					files
				);
			}
		}

		// Health.md's individual workout exporter commonly writes Markdown notes
		// into metric-specific subfolders. Keep the existing flat JSON/CSV behavior,
		// but always allow Markdown workout notes a modest recursive search so they
		// are discovered without requiring users to change the folder granularity.
		this.collectMatchingFiles(
			folder,
			folder.path,
			pattern,
			Math.max(4, dataFolderMaxDepth(granularity, this.settings.dataFolderCustomPathTemplate)),
			0,
			files,
			"md"
		);

		const byPath = new Map<string, TFile>();
		for (const file of files) byPath.set(file.path, file);
		return Array.from(byPath.values()).sort((a, b) => a.path.localeCompare(b.path));
	}

	private collectRollupFiles(
		folder: TFolder,
		rootPath: string,
		pattern: string,
		files: TFile[],
		depth = 0
	): void {
		if (depth > 5) return;
		for (const child of folder.children) {
			if (child instanceof TFile) {
				if (this.matchesRollupFile(child, rootPath, pattern)) files.push(child);
				continue;
			}
			if (child instanceof TFolder) {
				this.collectRollupFiles(child, rootPath, pattern, files, depth + 1);
			}
		}
	}

	private collectMatchingFiles(
		folder: TFolder,
		rootPath: string,
		pattern: string,
		maxDepth: number,
		depth: number,
		files: TFile[],
		extension?: string
	): void {
		for (const child of folder.children) {
			if (child instanceof TFile) {
				if (
					(!extension || child.extension === extension) &&
					this.matchesDataFile(child, rootPath, pattern)
				) {
					files.push(child);
				}
				continue;
			}

			if (child instanceof TFolder && depth < maxDepth) {
				if (this.isRollupsFolder(child, rootPath)) continue;
				this.collectMatchingFiles(
					child,
					rootPath,
					pattern,
					maxDepth,
					depth + 1,
					files,
					extension
				);
			}
		}
	}

	/**
	 * Resolve `route_file` references on workouts parsed from Markdown/Bases
	 * notes by reading the sidecar JSON next to the note. Sidecars carry the
	 * full coordinate array the note itself omits.
	 */
	private async attachRouteSidecars(days: HealthDay[], report: DataLoaderLoadReport): Promise<void> {
		for (const day of days) {
			for (const workout of day.workouts ?? []) {
				if (!workout.routeFile || workout.route?.length) continue;
				const notePath = day.sourcePaths?.[day.sourcePaths.length - 1];
				if (!notePath) continue;
				const folder = notePath.includes("/")
					? notePath.slice(0, notePath.lastIndexOf("/"))
					: "";
				const sidecarPath = folder ? `${folder}/${workout.routeFile}` : workout.routeFile;
				const file = this.vault.getAbstractFileByPath(sidecarPath);
				if (!(file instanceof TFile)) {
					report.warnings.push(`${notePath} references route file ${workout.routeFile} that was not found.`);
					continue;
				}
				try {
					const route = parseRouteSidecar(await this.vault.read(file));
					if (route) {
						workout.route = route;
						if (workout.routePointCount === undefined) workout.routePointCount = route.length;
					} else {
						report.warnings.push(`${sidecarPath} is not a valid Health.md route file.`);
					}
				} catch {
					report.skippedFiles.push({
						path: sidecarPath,
						reason: "malformed-route-file",
					});
				}
			}
		}
	}

	private isRollupsFolder(folder: TFolder, rootPath: string): boolean {
		const relative = folder.path.startsWith(`${rootPath}/`)
			? folder.path.slice(rootPath.length + 1)
			: folder.path;
		return relative.split("/")[0] === "Rollups";
	}

	private matchesDataFile(file: TFile, rootPath: string, pattern: string): boolean {
		if (file.path.startsWith(`${rootPath}/Rollups/`)) return false;
		// Route sidecars are consumed via `route_file` references on workout notes,
		// never as standalone day or roll-up files.
		if (file.name.endsWith(".route.json")) return false;
		return matchesDataFilePath({
			name: file.name,
			extension: file.extension,
			path: file.path,
			rootPath,
			pattern,
		});
	}

	private matchesRollupFile(file: TFile, rootPath: string, pattern: string): boolean {
		if (file.name === HEALTHMD_DATA_DICTIONARY_FILENAME) return false;
		if (file.name.endsWith(".route.json")) return false;
		if (!["json", "csv", "md"].includes(file.extension)) return false;
		return matchesDataFilePath({
			name: file.name,
			extension: file.extension,
			path: file.path,
			rootPath,
			pattern,
		});
	}
}

function mergeSourcePaths(...pathLists: Array<string[] | undefined>): string[] | undefined {
	const paths = new Set<string>();
	for (const list of pathLists) {
		list?.forEach((path) => paths.add(path));
	}
	return paths.size ? Array.from(paths).sort((a, b) => a.localeCompare(b)) : undefined;
}

function withSourcePath(day: HealthDay, path: string): HealthDay {
	return {
		...day,
		sourcePaths: mergeSourcePaths(day.sourcePaths, [path]),
	};
}

function withRollupSourcePath(rollup: HealthRollupSummary, path: string): HealthRollupSummary {
	return {
		...rollup,
		sourcePaths: mergeSourcePaths(rollup.sourcePaths, [path]),
	};
}

function rollupKey(rollup: HealthRollupSummary): string {
	return `${rollup.rollupPeriod}|${rollup.periodId}`;
}

function rollupDetailScore(rollup: HealthRollupSummary): number {
	const currentVo2RuleBonus = rollup.metrics?.vo2_max?.rule === "latest" ? 1_000_000 : 0;
	return currentVo2RuleBonus + schemaVersionOf(rollup) * 1000 + Object.values(rollup).filter((value) => {
		if (Array.isArray(value)) return value.length > 0;
		if (value && typeof value === "object") return Object.keys(value as Record<string, unknown>).length > 0;
		return value !== undefined && value !== null && value !== "";
	}).length;
}

function mergeRollupMetrics(
	fallback: Record<string, HealthRollupMetric> | undefined,
	preferred: Record<string, HealthRollupMetric> | undefined
): Record<string, HealthRollupMetric> | undefined {
	const keys = new Set([...Object.keys(fallback ?? {}), ...Object.keys(preferred ?? {})]);
	if (!keys.size) return undefined;
	const merged: Record<string, HealthRollupMetric> = {};
	for (const key of keys) {
		const fallbackMetric = fallback?.[key];
		const preferredMetric = preferred?.[key];
		if (!fallbackMetric) {
			if (preferredMetric) merged[key] = preferredMetric;
			continue;
		}
		if (!preferredMetric) {
			merged[key] = fallbackMetric;
			continue;
		}
		// v7 corrected VO2 Max from a period maximum to the latest value. The
		// self-described rule wins even when its CSV container is unversioned.
		if (key === "vo2_max" && fallbackMetric.rule === "latest" && preferredMetric.rule !== "latest") {
			merged[key] = fallbackMetric;
			continue;
		}
		merged[key] = preferredMetric;
	}
	return merged;
}

function mergeRollups(a: HealthRollupSummary, b: HealthRollupSummary): HealthRollupSummary {
	const preferred = rollupDetailScore(b) >= rollupDetailScore(a) ? b : a;
	const fallback = preferred === b ? a : b;
	const preferredSchemaVersion = schemaVersionOf(preferred);
	return {
		...fallback,
		...preferred,
		// An unversioned CSV remains unversioned; do not relabel it with a stale
		// schema number from another representation of the same period.
		schemaVersion: preferredSchemaVersion || undefined,
		schema_version: preferredSchemaVersion || undefined,
		metrics: mergeRollupMetrics(fallback.metrics, preferred.metrics),
		sourcePaths: mergeSourcePaths(a.sourcePaths, b.sourcePaths),
	};
}

function dedupeRollups(rollups: HealthRollupSummary[], warnings: string[]): HealthRollupSummary[] {
	const byPeriod = new Map<string, HealthRollupSummary>();
	const conflictingPeriods = new Set<string>();
	for (const rollup of rollups) {
		const key = rollupKey(rollup);
		if (conflictingPeriods.has(key)) continue;
		const existing = byPeriod.get(key);
		if (existing && (!sleepAuthoritiesAgree(existing, rollup)
            || ((schemaVersionOf(existing) === 11 || schemaVersionOf(rollup) === 11)
                && existing.rollupRulesVersion !== rollup.rollupRulesVersion))) {
			warnings.push(`${rollup.periodId}: conflicting sleep attribution/profile or range rules; ambiguous rollup data was omitted.`);
			conflictingPeriods.add(key);
			byPeriod.delete(key);
		} else byPeriod.set(key, existing ? mergeRollups(existing, rollup) : rollup);
	}
	return Array.from(byPeriod.values()).sort((a, b) => {
		const startCompare = (a.startDate ?? "").localeCompare(b.startDate ?? "");
		return startCompare || a.rollupPeriod.localeCompare(b.rollupPeriod) || a.periodId.localeCompare(b.periodId);
	});
}

function workoutDetailScore(workout: WorkoutEntry): number {
	let score = 0;
	for (const value of Object.values(workout)) {
		if (Array.isArray(value)) score += value.length * 3;
		else if (value && typeof value === "object") score += Object.keys(value as Record<string, unknown>).length * 2;
		else if (value !== undefined && value !== null && value !== "") score += 1;
	}
	return score;
}

function workoutKey(workout: WorkoutEntry): string {
	const type = (workout.sport ?? workout.type ?? "workout").toLowerCase().trim();
	const start = workout.startTimeISO ?? workout.startTime ?? "";
	const duration = Number.isFinite(workout.duration) ? Math.round(workout.duration) : 0;
	const distance = workout.distanceMeters ?? workout.distance ?? 0;
	return `${start}|${type}|${duration}|${Math.round(distance)}`;
}

function preferArray<T>(next: T[] | undefined, prev: T[] | undefined): T[] | undefined {
	if (next && next.length) return next;
	return prev && prev.length ? prev : undefined;
}

function mergeWorkoutEntries(a: WorkoutEntry, b: WorkoutEntry): WorkoutEntry {
	const preferred = workoutDetailScore(b) >= workoutDetailScore(a) ? b : a;
	const fallback = preferred === b ? a : b;
	const merged: Record<string, unknown> = { ...fallback };
	for (const [key, value] of Object.entries(preferred)) {
		if (value !== undefined && value !== null) merged[key] = value;
	}

	return {
		...(merged as unknown as WorkoutEntry),
		heartRateZones: preferArray(preferred.heartRateZones, fallback.heartRateZones),
		laps: preferArray(preferred.laps, fallback.laps),
		splits: preferArray(preferred.splits, fallback.splits),
		route: preferArray(preferred.route, fallback.route),
		timeSeries: preferred.timeSeries ?? fallback.timeSeries,
	};
}

function mergeWorkouts(a: WorkoutEntry[] | undefined, b: WorkoutEntry[] | undefined): WorkoutEntry[] | undefined {
	const all = [...(a ?? []), ...(b ?? [])];
	if (!all.length) return undefined;
	const byKey = new Map<string, WorkoutEntry>();
	const unkeyed: WorkoutEntry[] = [];
	for (const workout of all) {
		const key = workoutKey(workout);
		if (key.startsWith("|") || key.includes("||0|0")) {
			unkeyed.push(workout);
			continue;
		}
		const existing = byKey.get(key);
		byKey.set(key, existing ? mergeWorkoutEntries(existing, workout) : workout);
	}
	return [...Array.from(byKey.values()), ...unkeyed].sort((left, right) => {
		const aStart = left.startTimeISO ?? left.startTime ?? "";
		const bStart = right.startTimeISO ?? right.startTime ?? "";
		return aStart.localeCompare(bStart);
	});
}

function medicationDetailKey(item: MedicationInventoryItem): string {
	return (item.conceptIdentifier ?? item.concept_identifier ?? item.name ?? item.displayName ?? item.display_name ?? "").toLowerCase().trim();
}

function mergeMedicationDetails(
	a: MedicationInventoryItem[] | undefined,
	b: MedicationInventoryItem[] | undefined
): MedicationInventoryItem[] | undefined {
	const all = [...(a ?? []), ...(b ?? [])];
	if (!all.length) return undefined;
	const byKey = new Map<string, MedicationInventoryItem>();
	const unkeyed: MedicationInventoryItem[] = [];
	for (const item of all) {
		const key = medicationDetailKey(item);
		if (!key) {
			unkeyed.push(item);
			continue;
		}
		const existing = byKey.get(key);
		byKey.set(key, existing ? { ...existing, ...item } : item);
	}
	return [...Array.from(byKey.values()), ...unkeyed].sort((left, right) =>
		(left.displayName ?? left.display_name ?? left.name ?? "").localeCompare(right.displayName ?? right.display_name ?? right.name ?? "")
	);
}

function medicationDoseEventKey(event: MedicationDoseEvent): string {
	return (event.id ?? `${event.scheduledDate ?? event.scheduled_date ?? event.startDate ?? event.start_date ?? ""}|${event.name ?? ""}|${event.status ?? ""}`).toLowerCase().trim();
}

function mergeMedicationDoseEvents(
	a: MedicationDoseEvent[] | undefined,
	b: MedicationDoseEvent[] | undefined
): MedicationDoseEvent[] | undefined {
	const all = [...(a ?? []), ...(b ?? [])];
	if (!all.length) return undefined;
	const byKey = new Map<string, MedicationDoseEvent>();
	const unkeyed: MedicationDoseEvent[] = [];
	for (const event of all) {
		const key = medicationDoseEventKey(event);
		if (!key || key.startsWith("||")) {
			unkeyed.push(event);
			continue;
		}
		const existing = byKey.get(key);
		byKey.set(key, existing ? { ...existing, ...event } : event);
	}
	return [...Array.from(byKey.values()), ...unkeyed].sort((left, right) => {
		const leftDate = left.scheduledDate ?? left.scheduled_date ?? left.startDate ?? left.start_date ?? "";
		const rightDate = right.scheduledDate ?? right.scheduled_date ?? right.startDate ?? right.start_date ?? "";
		return leftDate.localeCompare(rightDate);
	});
}

function mergeStringLists(a: string[] | undefined, b: string[] | undefined): string[] | undefined {
	const merged = [...(a ?? []), ...(b ?? [])].filter(Boolean);
	if (!merged.length) return undefined;
	return Array.from(new Set(merged)).sort((left, right) => left.localeCompare(right));
}

function objectDetailScore(value: unknown): number {
	if (!value || typeof value !== "object") return 0;
	let score = 0;
	for (const item of Object.values(value as Record<string, unknown>)) {
		if (Array.isArray(item)) score += item.length * 3;
		else if (item && typeof item === "object") score += Object.keys(item).length * 2;
		else if (item !== undefined && item !== null && item !== "") score += 1;
	}
	return score;
}

function dayFormatPriority(day: HealthDay): number {
	let priority = 0;
	for (const path of day.sourcePaths ?? []) {
		const normalized = path.toLowerCase();
		if (normalized.endsWith(".json") || normalized.includes("/json/")) priority = Math.max(priority, 4);
		else if (normalized.includes("/bases/")) priority = Math.max(priority, 3);
		else if (normalized.endsWith(".md") || normalized.includes("/markdown/")) priority = Math.max(priority, 2);
		else if (normalized.endsWith(".csv") || normalized.includes("/csv/")) priority = Math.max(priority, 1);
	}
	return priority;
}

function dayDetailScore(day: HealthDay): number {
	return schemaVersionOf(day) * 1_000_000 +
		dayFormatPriority(day) * 10_000 +
		objectDetailScore(day.activity) +
		objectDetailScore(day.heart) +
		objectDetailScore(day.vitals) +
		objectDetailScore(day.sleep) +
		objectDetailScore(day.mobility) +
		objectDetailScore(day.mood) +
		objectDetailScore(day.mindfulness) +
		objectDetailScore(day.hearing) +
		Math.min(500, Object.keys(day.canonicalMetrics ?? {}).length) +
		objectDetailScore({
			medicationCount: day.medicationCount ?? day.medication_count,
			activeMedicationCount: day.activeMedicationCount ?? day.active_medication_count,
			archivedMedicationCount: day.archivedMedicationCount ?? day.archived_medication_count,
			medicationDoseCount: day.medicationDoseCount ?? day.medication_dose_count,
			medicationTakenCount: day.medicationTakenCount ?? day.medication_taken_count,
			medicationSkippedCount: day.medicationSkippedCount ?? day.medication_skipped_count,
			medications: day.medications,
			medicationDetails: day.medicationDetails ?? day.medication_details,
			medicationDoseEvents: day.medicationDoseEvents ?? day.medication_dose_events,
		}) +
		(day.workouts ?? []).reduce((sum, workout) => sum + workoutDetailScore(workout), 0);
}

function preferMeaningfulValue(fallback: unknown, preferred: unknown): unknown {
	if (preferred === undefined || preferred === null || preferred === "") return fallback;
	if (Array.isArray(preferred) && preferred.length === 0 && Array.isArray(fallback) && fallback.length > 0) return fallback;
	// Zero and false are explicit values, not missing data.
	return preferred;
}

function captureDetailScore(capture: HealthMdCaptureSummary | undefined): number {
	if (!capture) return 0;
	return [
		capture.archiveSchema,
		capture.archiveVersion,
		capture.recordCount,
		capture.externalRecordCount,
		capture.queryFailureCount,
		capture.warningCount,
		capture.partialFailureCount,
		capture.queryStatusCounts,
	].filter((value) => value !== undefined).length;
}

function mergeCaptureSummaries(
	preferred: HealthMdCaptureSummary | undefined,
	fallback: HealthMdCaptureSummary | undefined,
	preferredSchemaVersion: number,
	fallbackSchemaVersion: number
): HealthMdCaptureSummary | undefined {
	if (!preferred) {
		// Do not attach stale archive diagnostics from an older daily contract.
		return preferredSchemaVersion === fallbackSchemaVersion ? fallback : undefined;
	}
	if (!fallback) return preferred;

	const sameContract = preferredSchemaVersion === fallbackSchemaVersion;
	const sameCapture = preferred.status === fallback.status &&
		preferred.archiveSchema === fallback.archiveSchema &&
		preferred.archiveVersion === fallback.archiveVersion;
	if (!sameContract || !sameCapture) {
		const conflict = `Conflicting duplicate export capture metadata was ignored (${fallback.status} versus ${preferred.status}).`;
		return {
			...preferred,
			validationIssues: Array.from(new Set([...(preferred.validationIssues ?? []), conflict])),
		};
	}

	const richer = captureDetailScore(fallback) > captureDetailScore(preferred) ? fallback : preferred;
	const other = richer === preferred ? fallback : preferred;
	const validationIssues = Array.from(new Set([
		...(preferred.validationIssues ?? []),
		...(fallback.validationIssues ?? []),
	]));
	return {
		...other,
		...richer,
		// Status and archive identity always follow the preferred daily record.
		status: preferred.status,
		archiveSchema: preferred.archiveSchema,
		archiveVersion: preferred.archiveVersion,
		validationIssues: validationIssues.length ? validationIssues : undefined,
	};
}

function mergeSection<T extends object>(
	fallback: T | undefined,
	preferred: T | undefined
): T | undefined {
	if (!fallback) return preferred;
	if (!preferred) return fallback;
	const fallbackRecord = fallback as Record<string, unknown>;
	const merged: Record<string, unknown> = { ...fallbackRecord };
	for (const [key, value] of Object.entries(preferred)) {
		merged[key] = preferMeaningfulValue(fallbackRecord[key], value);
	}
	return merged as T;
}

/** A display table must not replace the complete native objects for the same intervals. */
function mergeNativeSleep(fallback: HealthDay["sleep"], preferred: HealthDay["sleep"]): HealthDay["sleep"] {
    const merged = mergeSection(fallback, preferred);
    if (!merged || !fallback || !preferred) return merged;
    function richer<T extends object>(a: T[] | undefined, b: T[] | undefined, key: (value: T) => string): T[] | undefined {
        if (!a || !b || a.length !== b.length) return b?.length ? b : a;
        const keys = (values: T[]) => values.map(key).sort().join("\n");
        if (a.length !== b.length || keys(a) !== keys(b)) throw new QuantitySourceConflict("conflicting native quantity capture records");
        return a.reduce((sum, value) => sum + objectDetailScore(value), 0) > b.reduce((sum, value) => sum + objectDetailScore(value), 0) ? a : b;
    }
    merged.sleepStages = richer(fallback.sleepStages, preferred.sleepStages,
        value => JSON.stringify([value.stage,value.startDate,value.endDate,value.durationSeconds])) ?? [];
    merged.sleepSessions = richer(fallback.sleepSessions, preferred.sleepSessions,
        value => JSON.stringify([value.startTimeISO,value.endTimeISO]));
    return merged;
}

class QuantitySourceConflict extends Error {}

function sourceObject(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Missing projections may add facts; two recorded values must agree. */
function mergeQuantityFacts(a: unknown, b: unknown): unknown {
    if (sourceObject(a) && sourceObject(b)) {
        return Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].map(key => [key,
            Object.prototype.hasOwnProperty.call(a, key) && Object.prototype.hasOwnProperty.call(b, key) ? mergeQuantityFacts(a[key], b[key])
                : Object.prototype.hasOwnProperty.call(b, key) ? b[key] : a[key]]));
    }
    if (Array.isArray(a) && Array.isArray(b) && a.length === b.length) {
        return a.map((value: unknown, index) => mergeQuantityFacts(value, b[index]));
    }
    if (Object.is(a, b)) return a;
    throw new QuantitySourceConflict("conflicting native quantity source facts");
}

function mergeNativeSources<T>(a: T[], b: T[], key: (value: T) => string, merge: (a: T, b: T) => T): T[] {
    if (!a.length || !b.length) return b.length ? b : a;
    const keys = (values: T[]) => values.map(key).sort().join("\n");
    if (a.length !== b.length || keys(a) !== keys(b)) throw new QuantitySourceConflict("conflicting native capture records");
    const buckets = new Map<string, T[]>();
    for (const value of a) {
        const identity = key(value);
        const bucket = buckets.get(identity) ?? [];
        bucket.push(value);
        buckets.set(identity, bucket);
    }
    return b.map(value => {
        const remaining = buckets.get(key(value)) ?? [];
        for (let index = 0; index < remaining.length; index++) {
            try {
                const result = merge(remaining[index], value);
                remaining.splice(index, 1);
                return result;
            } catch (error) {
                if (!(error instanceof QuantitySourceConflict)) throw error;
            }
        }
        throw new QuantitySourceConflict("conflicting native source facts");
    });
}

function mergeNativeQuantities(fallback: NativeQuantityDetail[] = [], preferred: NativeQuantityDetail[] = []): NativeQuantityDetail[] {
    const identities = [...new Set([...fallback,...preferred].map(value => value.metric))];
    return identities.flatMap(identity => mergeNativeSources(fallback.filter(value => value.metric === identity), preferred.filter(value => value.metric === identity),
        value => JSON.stringify([value.unit,value.sample.timestamp,value.sample.value]), (a,b) => {
            const source = mergeQuantityFacts(a.sample,b.sample);
            if (!sourceObject(source)) throw new QuantitySourceConflict();
            return {...b,sample:{...source,timestamp:b.sample.timestamp,value:b.sample.value}};
        }));
}

function mergeNativeCorrelations(a: NativeCorrelationDetail[] = [], b: NativeCorrelationDetail[] = []): NativeCorrelationDetail[] {
    return mergeNativeSources(a,b,value=>JSON.stringify([value.unit,value.sample.timestamp,value.sample.endDate ?? null,value.sample.systolic,value.sample.diastolic]), (a,b)=>{
        const source = mergeQuantityFacts(a.sample,b.sample);
        if (!sourceObject(source)) throw new QuantitySourceConflict();
        return {...b,sample:{...source,timestamp:b.sample.timestamp,systolic:b.sample.systolic,diastolic:b.sample.diastolic}};
    });
}

function mergeNativeActivity(a: NativeActivityDetail[] = [], b: NativeActivityDetail[] = []): NativeActivityDetail[] {
    const metrics = [...new Set([...a, ...b].map(record => record.metric))];
    return metrics.flatMap(metric => mergeNativeSources(a.filter(record => record.metric === metric), b.filter(record => record.metric === metric),
        record => JSON.stringify([record.metric, record.unit, record.sample.timestamp ?? record.sample.startTimeISO,
            sourceObject(record.sample.exactEndTime) ? [record.sample.exactEndTime.epochSecond, record.sample.exactEndTime.nano] : null,
            record.sample.value ?? record.sample.intensity, record.sample.duration]), (left, right) => {
            const source = mergeQuantityFacts(left.sample, right.sample);
            if (!sourceObject(source)) throw new QuantitySourceConflict();
            return {...right, sample: source};
        }));
}

function mergeNativeMindfulness(a: NativeMindfulnessDetail[] = [], b: NativeMindfulnessDetail[] = []): NativeMindfulnessDetail[] {
    return mergeNativeSources(a, b, value => JSON.stringify([value.metric, value.sample.id ?? null,
        value.sample.timestamp ?? value.sample.startTimeISO, value.sample.endDate ?? value.sample.endTimeISO]), (left, right) => {
        const source = mergeQuantityFacts(left.sample, right.sample);
        if (!sourceObject(source)) throw new QuantitySourceConflict();
        return {...right, sample: source};
    });
}

function mergeNativeWorkouts(a: NativeWorkoutDetail[] = [], b: NativeWorkoutDetail[] = []): NativeWorkoutDetail[] {
    return mergeNativeSources(a, b, value => JSON.stringify([value.sample.type, value.sample.startTimeISO,
        value.sample.endTimeISO, value.sample.duration, value.sample.elapsedDuration]), (left, right) => {
        const sample = mergeQuantityFacts(left.sample, right.sample);
        if (!sourceObject(sample) || typeof sample.type !== "string" || typeof sample.duration !== "number") throw new QuantitySourceConflict();
        return {...right, sample: {...sample, type: sample.type, duration: sample.duration}};
    });
}

/** Merge two HealthDay objects for the same date, preferring newer schema/richer fields. */
function mergeDays(a: HealthDay, b: HealthDay): HealthDay {
    if (successorSleepDetails(a.schema_profile) && a.providers?.whoop !== undefined && b.providers?.whoop !== undefined
        && !nativeSourceRecordsAgree([a.providers.whoop], [b.providers.whoop])) {
        throw new QuantitySourceConflict("conflicting native provider facts");
    }
	const preferred = dayDetailScore(b) >= dayDetailScore(a) ? b : a;
	const fallback = preferred === b ? a : b;
	const schemaVersion = Math.max(schemaVersionOf(a), schemaVersionOf(b));
	const unitSystem = preferred.unitSystem ?? preferred.unit_system ?? fallback.unitSystem ?? fallback.unit_system;
	const rawCapture = mergeCaptureSummaries(
		preferred.rawCapture,
		fallback.rawCapture,
		captureContractOf(schemaVersionOf(preferred)),
		captureContractOf(schemaVersionOf(fallback))
	);
	const timeContext = preferred.timeContext ?? preferred.time_context ?? fallback.timeContext ?? fallback.time_context;
	const nativeWhoopDay = preferred.providers && "whoop" in preferred.providers ? preferred
		: fallback.providers && "whoop" in fallback.providers ? fallback : undefined;
	// An unsupported native contract must not be reinterpreted via an older flat export.
	const whoop = nativeWhoopDay && !nativeWhoopDay.whoop ? undefined : mergeWhoop(preferred.whoop, fallback.whoop);
	const providers = mergeSection(fallback.providers, preferred.providers);
	if (providers && whoop?.source === "typed") {
		const owner = whoop === preferred.whoop ? preferred : fallback;
		if (owner.providers) providers.whoop = owner.providers.whoop;
	}

	const result: HealthDay = {
		// Preserve versioned summary sections that do not yet have dedicated
		// visualizations. Parsers remove canonical archive payloads before merge.
		...fallback,
		...preferred,
		type: "health-data",
		date: a.date,
		schema: preferred.schema ?? fallback.schema,
		schema_profile: preferred.schema_profile ?? fallback.schema_profile,
		schemaProfile: preferred.schemaProfile ?? fallback.schemaProfile,
		schemaVersion: schemaVersion || undefined,
		schema_version: schemaVersion || undefined,
		sourcePaths: mergeSourcePaths(a.sourcePaths, b.sourcePaths),
		units: preferred.units ?? fallback.units,
		unitSystem,
		unit_system: unitSystem,
		timeContext,
		time_context: timeContext,
		rawCapture,
		raw_capture_status: rawCapture?.status,
		activity: mergeSection(fallback.activity, preferred.activity),
		heart: mergeSection(fallback.heart, preferred.heart),
		vitals: mergeSection(fallback.vitals, preferred.vitals),
		sleep: successorSleepDetails(preferred.schema_profile) ? mergeNativeSleep(fallback.sleep, preferred.sleep) : mergeSection(fallback.sleep, preferred.sleep),
		mobility: mergeSection(fallback.mobility, preferred.mobility),
		workouts: mergeWorkouts(a.workouts, b.workouts),
		mood: mergeSection(fallback.mood, preferred.mood),
		mindfulness: mergeSection(fallback.mindfulness, preferred.mindfulness),
		medicationCount: preferMeaningfulValue(fallback.medicationCount ?? fallback.medication_count, preferred.medicationCount ?? preferred.medication_count) as number | undefined,
		medication_count: preferMeaningfulValue(fallback.medication_count ?? fallback.medicationCount, preferred.medication_count ?? preferred.medicationCount) as number | undefined,
		activeMedicationCount: preferMeaningfulValue(fallback.activeMedicationCount ?? fallback.active_medication_count, preferred.activeMedicationCount ?? preferred.active_medication_count) as number | undefined,
		active_medication_count: preferMeaningfulValue(fallback.active_medication_count ?? fallback.activeMedicationCount, preferred.active_medication_count ?? preferred.activeMedicationCount) as number | undefined,
		archivedMedicationCount: preferMeaningfulValue(fallback.archivedMedicationCount ?? fallback.archived_medication_count, preferred.archivedMedicationCount ?? preferred.archived_medication_count) as number | undefined,
		archived_medication_count: preferMeaningfulValue(fallback.archived_medication_count ?? fallback.archivedMedicationCount, preferred.archived_medication_count ?? preferred.archivedMedicationCount) as number | undefined,
		medicationDoseCount: preferMeaningfulValue(fallback.medicationDoseCount ?? fallback.medication_dose_count, preferred.medicationDoseCount ?? preferred.medication_dose_count) as number | undefined,
		medication_dose_count: preferMeaningfulValue(fallback.medication_dose_count ?? fallback.medicationDoseCount, preferred.medication_dose_count ?? preferred.medicationDoseCount) as number | undefined,
		medicationTakenCount: preferMeaningfulValue(fallback.medicationTakenCount ?? fallback.medication_taken_count, preferred.medicationTakenCount ?? preferred.medication_taken_count) as number | undefined,
		medication_taken_count: preferMeaningfulValue(fallback.medication_taken_count ?? fallback.medicationTakenCount, preferred.medication_taken_count ?? preferred.medicationTakenCount) as number | undefined,
		medicationSkippedCount: preferMeaningfulValue(fallback.medicationSkippedCount ?? fallback.medication_skipped_count, preferred.medicationSkippedCount ?? preferred.medication_skipped_count) as number | undefined,
		medication_skipped_count: preferMeaningfulValue(fallback.medication_skipped_count ?? fallback.medicationSkippedCount, preferred.medication_skipped_count ?? preferred.medicationSkippedCount) as number | undefined,
		medications: mergeStringLists(fallback.medications, preferred.medications),
		medicationDetails: mergeMedicationDetails(fallback.medicationDetails ?? fallback.medication_details, preferred.medicationDetails ?? preferred.medication_details),
		medication_details: mergeMedicationDetails(fallback.medication_details ?? fallback.medicationDetails, preferred.medication_details ?? preferred.medicationDetails),
		medicationDoseEvents: mergeMedicationDoseEvents(fallback.medicationDoseEvents ?? fallback.medication_dose_events, preferred.medicationDoseEvents ?? preferred.medication_dose_events),
		medication_dose_events: mergeMedicationDoseEvents(fallback.medication_dose_events ?? fallback.medicationDoseEvents, preferred.medication_dose_events ?? preferred.medicationDoseEvents),
		hearing: mergeSection(fallback.hearing, preferred.hearing),
		canonicalMetrics: mergeSection(fallback.canonicalMetrics, preferred.canonicalMetrics),
		providers,
		whoop,
	};
    if (successorSleepDetails(result.schema_profile)) {
        attachNativeWorkoutDetails(result, mergeNativeWorkouts(fallback.nativeWorkoutDetails, preferred.nativeWorkoutDetails));
        attachNativeQuantityDetails(result, mergeNativeQuantities(fallback.nativeQuantityDetails, preferred.nativeQuantityDetails));
        attachNativeCorrelationDetails(result, mergeNativeCorrelations(fallback.nativeCorrelationDetails, preferred.nativeCorrelationDetails));
        attachNativeActivityDetails(result, mergeNativeActivity(fallback.nativeActivityDetails, preferred.nativeActivityDetails));
        attachNativeMindfulnessDetails(result, mergeNativeMindfulness(fallback.nativeMindfulnessDetails, preferred.nativeMindfulnessDetails));
    }
    return result;
}
