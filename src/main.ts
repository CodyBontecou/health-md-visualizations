import {
	AbstractInputSuggest,
	App,
	MarkdownView,
	Modal,
	Notice,
	Plugin,
	PluginSettingTab,
	Setting,
	TFile,
	TAbstractFile,
	TFolder,
	normalizePath,
} from "obsidian";
import {
	ColorSchemeId,
	DataFolderGranularity,
	DataPointClickAction,
	HealthMdSettings,
} from "./types";
import { DataLoader } from "./data-loader";
import {
	DATA_FOLDER_PATH_TEMPLATE_VARIABLES,
	DEFAULT_CUSTOM_DATA_FOLDER_PATH_TEMPLATE,
	normalizeDataFolderPathTemplate,
} from "./data-folder-layout";
import { COLOR_SCHEMES } from "./canvas-utils";
import {
	DEFAULT_MAP_TILE_ATTRIBUTION,
	DEFAULT_MAP_TILE_URL,
	migrateRetiredMapTileDefaults,
} from "./map-tiles";
import { renderCodeBlock } from "./renderer";
import { openInsertVisualizationWizard } from "./insert-wizard";
import { buildDashboardMarkdown, DASHBOARD_NOTE_PATH } from "./dashboard-note";
import {
	HEALTH_MD_SOURCE_EXTENSIONS,
	HEALTH_MD_SOURCE_VIEW_TYPE,
	HealthMdSourceFileView,
} from "./source-file-view";

const DEFAULT_SETTINGS: HealthMdSettings = {
	dataFolder: "Health",
	filePattern: "*",
	dataFormat: "auto",
	dataFolderGranularity: "flat",
	dataFolderCustomPathTemplate: DEFAULT_CUSTOM_DATA_FOLDER_PATH_TEMPLATE,
	theme: "auto",
	defaultWidth: 800,
	defaultHeight: 400,
	colorScheme: "default",
	colorAccent: "#2dd4bf",
	colorSecondary: "#f59e0b",
	colorHeart: "#ef4444",
	colorSleepDeep: "#312e81",
	colorSleepRem: "#7c3aed",
	colorSleepCore: "#2dd4bf",
	colorSleepAwake: "#f59e0b",
	unitSystem: "auto",
	dataPointClickAction: "pin",
	mapTilesEnabled: true,
	mapTileUrl: DEFAULT_MAP_TILE_URL,
	mapTileAttribution: DEFAULT_MAP_TILE_ATTRIBUTION,
};

const DATA_POINT_CLICK_ACTIONS: DataPointClickAction[] = ["pin", "source", "daily"];
const DATA_FOLDER_GRANULARITIES: DataFolderGranularity[] = [
	"flat",
	"year",
	"month",
	"week",
	"day",
	"custom",
];

interface HealthMdSettingItem {
	name?: string;
	desc?: string;
	type?: "group" | "list";
	heading?: string;
	visible?: boolean | (() => boolean);
	items?: HealthMdSettingItem[];
	render?: (setting: Setting) => void;
}

function isDataPointClickAction(value: unknown): value is DataPointClickAction {
	return typeof value === "string" && DATA_POINT_CLICK_ACTIONS.includes(value as DataPointClickAction);
}

function isDataFolderGranularity(value: unknown): value is DataFolderGranularity {
	return typeof value === "string" && DATA_FOLDER_GRANULARITIES.includes(value as DataFolderGranularity);
}

function isColorSchemeId(value: unknown): value is ColorSchemeId {
	return (
		typeof value === "string" &&
		(value === "theme" || value === "custom" || Boolean(Object.prototype.hasOwnProperty.call(COLOR_SCHEMES, value)))
	);
}

function isUnitPreference(value: unknown): value is HealthMdSettings["unitSystem"] {
	return typeof value === "string" && (value === "auto" || value === "metric" || value === "imperial");
}

export default class HealthMdPlugin extends Plugin {
	settings: HealthMdSettings = DEFAULT_SETTINGS;
	dataLoader!: DataLoader;
	private drawCallbacks = new Set<() => void>();
	// Timer ids are per window: keep the window the timer was set on so it is
	// cleared there even if another (popout) window is active by then.
	private dataRefreshTimer: { win: Window; id: number } | null = null;

	registerDraw(fn: () => void): () => void {
		this.drawCallbacks.add(fn);
		return () => this.drawCallbacks.delete(fn);
	}

	redrawAll(): void {
		this.drawCallbacks.forEach((fn) => fn());
	}

	async onload(): Promise<void> {
		await this.loadSettings();
		this.dataLoader = new DataLoader(this.app.vault, this.settings, this.app.metadataCache);

		this.registerMarkdownCodeBlockProcessor(
			"health-viz",
			(source, el, ctx) => renderCodeBlock(this, source, el, ctx)
		);

		this.addSettingTab(new HealthMdSettingTab(this.app, this));

		this.registerView(
			HEALTH_MD_SOURCE_VIEW_TYPE,
			(leaf) => new HealthMdSourceFileView(leaf)
		);
		this.registerExtensions(HEALTH_MD_SOURCE_EXTENSIONS, HEALTH_MD_SOURCE_VIEW_TYPE);

		// Re-render open reading views after native exports change their source files.
		const refresh = (file: TAbstractFile) => this.scheduleDataRefresh(file.path);
		this.registerEvent(this.app.vault.on("create", refresh));
		this.registerEvent(this.app.vault.on("modify", refresh));
		this.registerEvent(this.app.vault.on("delete", refresh));
		this.registerEvent(this.app.vault.on("rename", (file, oldPath) => {
			this.scheduleDataRefresh(file.path);
			this.scheduleDataRefresh(oldPath);
		}));
		// Markdown frontmatter can be indexed after the vault modify event.
		this.registerEvent(this.app.metadataCache.on("changed", (file) => this.scheduleDataRefresh(file.path)));
		this.register(() => {
			this.cancelDataRefresh();
		});

		this.addCommand({
			id: "insert-health-chart",
			name: "Insert health visualization",
			editorCallback: (editor) => {
				openInsertVisualizationWizard(this.app, editor, this.settings);
			},
		});

		this.addCommand({
			id: "open-health-dashboard",
			name: "Open health dashboard",
			callback: () => {
				void this.openDashboardNote();
			},
		});

		this.addCommand({
			id: "regenerate-health-dashboard",
			name: "Regenerate health dashboard",
			callback: () => {
				new ConfirmModal(
					this.app,
					"Regenerate health dashboard",
					`This overwrites ${DASHBOARD_NOTE_PATH} with freshly generated documentation. Any edits you made to that note are lost.`,
					"Regenerate",
					() => {
						void this.openDashboardNote(true);
					}
				).open();
			},
		});

		this.addRibbonIcon("heart-pulse", "Health.md dashboard", () => {
			void this.openDashboardNote();
		});
	}

	async openDashboardNote(regenerate = false): Promise<void> {
		const path = normalizePath(DASHBOARD_NOTE_PATH);
		const existing = this.app.vault.getAbstractFileByPath(path);
		try {
			if (existing instanceof TFile) {
				if (regenerate) {
					await this.app.vault.modify(existing, buildDashboardMarkdown(this.manifest.version));
				}
				await this.revealDashboardNote(existing);
				return;
			}
			const file = await this.app.vault.create(path, buildDashboardMarkdown(this.manifest.version));
			await this.revealDashboardNote(file);
		} catch (error) {
			console.error("Health.md: failed to write the dashboard note", error);
			new Notice(`Health.md: could not write the dashboard note (${path}).`);
		}
	}

	private async revealDashboardNote(file: TFile): Promise<void> {
		for (const leaf of this.app.workspace.getLeavesOfType("markdown")) {
			if (leaf.view instanceof MarkdownView && leaf.view.file?.path === file.path) {
				await this.app.workspace.revealLeaf(leaf);
				return;
			}
		}
		await this.app.workspace.getLeaf("tab").openFile(file);
	}

	async loadSettings(): Promise<void> {
		this.settings = Object.assign(
			{},
			DEFAULT_SETTINGS,
			await this.loadData() as Partial<HealthMdSettings>
		);
		if (!isDataPointClickAction(this.settings.dataPointClickAction)) {
			this.settings.dataPointClickAction = DEFAULT_SETTINGS.dataPointClickAction;
		}
		if (!isDataFolderGranularity(this.settings.dataFolderGranularity)) {
			this.settings.dataFolderGranularity = DEFAULT_SETTINGS.dataFolderGranularity;
		}
		if (!isColorSchemeId(this.settings.colorScheme)) {
			this.settings.colorScheme = DEFAULT_SETTINGS.colorScheme;
		}
		if (!isUnitPreference(this.settings.unitSystem)) {
			this.settings.unitSystem = DEFAULT_SETTINGS.unitSystem;
		}
		this.settings.dataFolderCustomPathTemplate = normalizeDataFolderPathTemplate(
			this.settings.dataFolderCustomPathTemplate ??
				DEFAULT_CUSTOM_DATA_FOLDER_PATH_TEMPLATE
		);
		migrateRetiredMapTileDefaults(this.settings);
	}

	async saveSettings(): Promise<void> {
		await this.saveData(this.settings);
	}

	private scheduleDataRefresh(path: string): void {
		const folder = this.settings.dataFolder.replace(/\/+$/g, "");
		if (path !== folder && !path.startsWith(folder + "/")) return;
		this.dataLoader.invalidate();
		this.cancelDataRefresh();
		const win = activeWindow;
		const id = win.setTimeout(() => {
			this.dataRefreshTimer = null;
			this.dataLoader.invalidate();
			this.refreshViews();
		}, 200);
		this.dataRefreshTimer = { win, id };
	}

	private cancelDataRefresh(): void {
		if (this.dataRefreshTimer === null) return;
		this.dataRefreshTimer.win.clearTimeout(this.dataRefreshTimer.id);
		this.dataRefreshTimer = null;
	}

	refreshViews(): void {
		this.app.workspace.getLeavesOfType("markdown").forEach((leaf) => {
			if (leaf.view instanceof MarkdownView) {
				leaf.view.previewMode.rerender(true);
			}
		});
	}
}

class ConfirmModal extends Modal {
	constructor(
		app: App,
		private readonly title: string,
		private readonly body: string,
		private readonly confirmLabel: string,
		private readonly onConfirm: () => void
	) {
		super(app);
	}

	onOpen(): void {
		this.titleEl.setText(this.title);
		this.contentEl.createEl("p", { text: this.body });
		const buttons = this.contentEl.createDiv({ cls: "modal-button-container" });
		buttons.createEl("button", { text: "Cancel" })
			.addEventListener("click", () => this.close());
		buttons.createEl("button", { text: this.confirmLabel, cls: "mod-warning" })
			.addEventListener("click", () => {
				this.close();
				this.onConfirm();
			});
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

class FolderInputSuggest extends AbstractInputSuggest<string> {
	constructor(app: App, inputEl: HTMLInputElement) {
		super(app, inputEl);
		this.limit = 200;
	}

	private getFolderPaths(): string[] {
		return this.app.vault
			.getAllLoadedFiles()
			.filter((f): f is TFolder => f instanceof TFolder)
			.map((f) => f.path)
			.filter((path) => path.length > 0 && path !== "/")
			.sort((a, b) => a.localeCompare(b));
	}

	protected getSuggestions(query: string): string[] {
		const q = query.trim().toLowerCase();
		const folders = this.getFolderPaths();
		if (!q) return folders;
		return folders.filter((path) => path.toLowerCase().includes(q));
	}

	renderSuggestion(value: string, el: HTMLElement): void {
		el.setText(value);
	}
}

class HealthMdSettingTab extends PluginSettingTab {
	plugin: HealthMdPlugin;

	constructor(app: App, plugin: HealthMdPlugin) {
		super(app, plugin);
		this.plugin = plugin;
	}

	display(): void {
		const { containerEl } = this;
		containerEl.empty();
		this.renderSettingItems(containerEl, this.getSettingItems());
	}

	private renderSettingItems(containerEl: HTMLElement, items: HealthMdSettingItem[]): void {
		for (const item of items) {
			if (item.visible === false) continue;
			if (typeof item.visible === "function" && !item.visible()) continue;

			if (item.type === "group" || item.type === "list") {
				if (item.heading) new Setting(containerEl).setName(item.heading).setHeading();
				if (item.items) this.renderSettingItems(containerEl, item.items);
				continue;
			}

			if (item.render) {
				const setting = new Setting(containerEl).setName(item.name ?? "");
				if (item.desc) setting.setDesc(item.desc);
				item.render(setting);
			}
		}
	}

	private getSettingItems(): HealthMdSettingItem[] {
		const updateDataFolder = async (value: string): Promise<void> => {
			const next = value.trim().replace(/^\/+|\/+$/g, "");
			if (next === this.plugin.settings.dataFolder) return;
			this.plugin.settings.dataFolder = next;
			this.plugin.dataLoader.invalidate();
			await this.plugin.saveSettings();
			this.plugin.refreshViews();
		};

		const updateCustomPathTemplate = async (value: string): Promise<void> => {
			const next = normalizeDataFolderPathTemplate(value);
			if (next === this.plugin.settings.dataFolderCustomPathTemplate) return;
			this.plugin.settings.dataFolderCustomPathTemplate = next;
			this.plugin.dataLoader.invalidate();
			await this.plugin.saveSettings();
			this.plugin.refreshViews();
		};

		const customTemplateVariables = DATA_FOLDER_PATH_TEMPLATE_VARIABLES
			.map((variable) => `{${variable}}`)
			.join(", ");

		const colorInputs: Record<string, HTMLInputElement> = {};

		const applyScheme = async (schemeId: ColorSchemeId): Promise<void> => {
			this.plugin.settings.colorScheme = schemeId;
			if (schemeId !== "custom" && schemeId !== "theme") {
				const scheme = COLOR_SCHEMES[schemeId];
				this.plugin.settings.colorAccent = scheme.accent;
				this.plugin.settings.colorSecondary = scheme.secondary;
				this.plugin.settings.colorHeart = scheme.heart;
				this.plugin.settings.colorSleepDeep = scheme.sleepDeep;
				this.plugin.settings.colorSleepRem = scheme.sleepRem;
				this.plugin.settings.colorSleepCore = scheme.sleepCore;
				this.plugin.settings.colorSleepAwake = scheme.sleepAwake;
				// Sync color pickers to the new values.
				if (colorInputs["colorAccent"]) colorInputs["colorAccent"].value = scheme.accent;
				if (colorInputs["colorSecondary"]) colorInputs["colorSecondary"].value = scheme.secondary;
				if (colorInputs["colorHeart"]) colorInputs["colorHeart"].value = scheme.heart;
				if (colorInputs["colorSleepDeep"]) colorInputs["colorSleepDeep"].value = scheme.sleepDeep;
				if (colorInputs["colorSleepRem"]) colorInputs["colorSleepRem"].value = scheme.sleepRem;
				if (colorInputs["colorSleepCore"]) colorInputs["colorSleepCore"].value = scheme.sleepCore;
				if (colorInputs["colorSleepAwake"]) colorInputs["colorSleepAwake"].value = scheme.sleepAwake;
			}
			await this.plugin.saveSettings();
			this.plugin.redrawAll();
		};

		let schemeDropdown: HTMLSelectElement | undefined;
		const colorSettings: Array<{
			key: keyof HealthMdSettings;
			name: string;
			desc: string;
		}> = [
			{ key: "colorAccent", name: "Accent", desc: "Primary color for activity charts (steps, breathing, rings)" },
			{ key: "colorSecondary", name: "Secondary", desc: "Secondary color for calories, asymmetry, and distance" },
			{ key: "colorHeart", name: "Heart rate", desc: "Color for heart rate stats" },
			{ key: "colorSleepDeep", name: "Deep sleep", desc: "Color for deep sleep stages" },
			{ key: "colorSleepRem", name: "REM sleep", desc: "Color for REM sleep stages" },
			{ key: "colorSleepCore", name: "Core sleep", desc: "Color for core sleep stages" },
			{ key: "colorSleepAwake", name: "Awake", desc: "Color for awake periods in sleep charts" },
		];

		return [
			{
				name: "Health.md schema compatibility",
				desc: this.plugin.dataLoader.getLastLoadSummary(),
				render: (setting) => {
					setting.addButton((button) =>
						button
							.setButtonText("Scan now")
							.onClick(async () => {
								this.plugin.dataLoader.invalidate();
								await this.plugin.dataLoader.load();
								setting.setDesc(this.plugin.dataLoader.getLastLoadSummary());
							})
					);
				},
			},
			{
				name: "Data folder",
				desc: "Path to the folder containing health data files. Start typing to pick an existing folder.",
				render: (setting) => {
					setting.addSearch((search) => {
						search
							.setPlaceholder("Health")
							.setValue(this.plugin.settings.dataFolder)
							.onChange(async (value) => {
								await updateDataFolder(value);
							});

						const folderSuggest = new FolderInputSuggest(this.app, search.inputEl);
						folderSuggest.onSelect((value) => {
							void updateDataFolder(value);
						});
						search.inputEl.addEventListener("focus", () => folderSuggest.open());
						search.inputEl.addEventListener("click", () => folderSuggest.open());
					});
				},
			},
			{
				name: "Data folder structure",
				desc: "Opt in to nested data folders. Flat keeps the existing direct-file behavior; nested choices scan up to that depth and also keep direct files loadable for gradual migrations.",
				render: (setting) => {
					setting.addDropdown((dropdown) =>
						dropdown
							.addOption("flat", "Flat (health/file.json)")
							.addOption("year", "Year folders (health/yyyy/file.json)")
							.addOption("month", "Month folders (health/yyyy/mm/file.json)")
							.addOption("week", "Week folders (health/yyyy/w23/file.json)")
							.addOption("day", "Day folders (health/yyyy/mm/dd/file.json)")
							.addOption("custom", "Custom template")
							.setValue(this.plugin.settings.dataFolderGranularity)
							.onChange(async (value) => {
								this.plugin.settings.dataFolderGranularity =
									value as DataFolderGranularity;
								this.plugin.dataLoader.invalidate();
								await this.plugin.saveSettings();
								this.plugin.refreshViews();
							})
					);
				},
			},
			{
				name: "Custom folder path template",
				desc: `Used when Data folder structure is Custom. Available variables: ${customTemplateVariables}. Example: {year}/{month}/{day}.`,
				render: (setting) => {
					setting.addText((text) =>
						text
							.setPlaceholder(DEFAULT_CUSTOM_DATA_FOLDER_PATH_TEMPLATE)
							.setValue(this.plugin.settings.dataFolderCustomPathTemplate)
							.onChange(async (value) => {
								await updateCustomPathTemplate(value);
							})
					);
				},
			},
			{
				name: "File pattern",
				desc: "Glob pattern to match file names or nested paths. Use * to include all supported files.",
				render: (setting) => {
					setting.addText((text) =>
						text
							.setPlaceholder("*")
							.setValue(this.plugin.settings.filePattern)
							.onChange(async (value) => {
								this.plugin.settings.filePattern = value.trim();
								this.plugin.dataLoader.invalidate();
								await this.plugin.saveSettings();
								this.plugin.refreshViews();
							})
					);
				},
			},
			{
				name: "Data format",
				desc: "Automatically detect file format by extension. Markdown and bases files must include YAML frontmatter.",
				render: (setting) => {
					setting.addDropdown((dropdown) =>
						dropdown
							.addOption("auto", "Auto-detect by extension")
							.addOption("json", "JSON")
							.addOption("csv", "CSV")
							.addOption("markdown", "Markdown (YAML frontmatter required)")
							.addOption("bases", "Obsidian bases (YAML frontmatter)")
							.setValue(this.plugin.settings.dataFormat)
							.onChange(async (value) => {
								this.plugin.settings.dataFormat = value as HealthMdSettings["dataFormat"];
								this.plugin.dataLoader.invalidate();
								await this.plugin.saveSettings();
								this.plugin.refreshViews();
							})
					);
				},
			},
			{
				name: "Theme",
				desc: "Color theme for visualizations",
				render: (setting) => {
					setting.addDropdown((dropdown) =>
						dropdown
							.addOption("auto", "Auto (match Obsidian)")
							.addOption("dark", "Dark")
							.addOption("light", "Light")
							.setValue(this.plugin.settings.theme)
							.onChange(async (value) => {
								this.plugin.settings.theme = value as "auto" | "dark" | "light";
								await this.plugin.saveSettings();
								this.plugin.redrawAll();
							})
					);
				},
			},
			{
				name: "Units",
				desc: "Display units for distance, weight, and body measurements. \"Auto\" follows the unit system declared by each health export (metric by default).",
				render: (setting) => {
					setting.addDropdown((dropdown) =>
						dropdown
							.addOption("auto", "Auto (follow data)")
							.addOption("metric", "Metric (km, kg)")
							.addOption("imperial", "Imperial (mi, lb)")
							.setValue(this.plugin.settings.unitSystem)
							.onChange(async (value) => {
								if (!isUnitPreference(value)) return;
								this.plugin.settings.unitSystem = value;
								await this.plugin.saveSettings();
								this.plugin.redrawAll();
							})
					);
				},
			},
			{
				name: "Default width",
				desc: "Default canvas width in pixels",
				render: (setting) => {
					setting.addText((text) =>
						text
							.setValue(String(this.plugin.settings.defaultWidth))
							.onChange(async (value) => {
								const num = parseInt(value, 10);
								if (!isNaN(num) && num > 0) {
									this.plugin.settings.defaultWidth = num;
									await this.plugin.saveSettings();
								}
							})
					);
				},
			},
			{
				name: "Default height",
				desc: "Default canvas height in pixels",
				render: (setting) => {
					setting.addText((text) =>
						text
							.setValue(String(this.plugin.settings.defaultHeight))
							.onChange(async (value) => {
								const num = parseInt(value, 10);
								if (!isNaN(num) && num > 0) {
									this.plugin.settings.defaultHeight = num;
									await this.plugin.saveSettings();
								}
							})
					);
				},
			},
			{
				name: "Data point click action",
				desc: "Choose what happens when clicking a hoverable point in canvas charts.",
				render: (setting) => {
					setting.addDropdown((dropdown) =>
						dropdown
							.addOption("pin", "Pin tooltip")
							.addOption("source", "Open source data file")
							.addOption("daily", "Open daily note")
							.setValue(this.plugin.settings.dataPointClickAction)
							.onChange(async (value) => {
								this.plugin.settings.dataPointClickAction = value as DataPointClickAction;
								await this.plugin.saveSettings();
							})
					);
				},
			},
			{
				type: "group",
				heading: "Colors",
				items: [
					{
						name: "Color scheme",
						desc: "Choose a preset palette, match the active Obsidian theme accent, or customize individual colors below",
						render: (setting) => {
							setting.addDropdown((dropdown) => {
								(Object.keys(COLOR_SCHEMES) as Array<Exclude<ColorSchemeId, "custom" | "theme">>).forEach((id) => {
									dropdown.addOption(id, COLOR_SCHEMES[id].label);
								});
								dropdown.addOption("theme", "Match Obsidian theme");
								dropdown.addOption("custom", "Custom");
								dropdown.setValue(this.plugin.settings.colorScheme);
								dropdown.onChange(async (value) => {
									await applyScheme(value as ColorSchemeId);
								});
								schemeDropdown = dropdown.selectEl;
							});
						},
					},
					...colorSettings.map(({ key, name, desc }) => ({
						name,
						desc,
						render: (setting: Setting) => {
							const input = setting.controlEl.createEl("input");
							input.type = "color";
							input.value = this.plugin.settings[key] as string;
							colorInputs[key] = input;
							input.addEventListener("change", () => {
								void (async () => {
									(this.plugin.settings[key] as string) = input.value;
									// Switch to custom when the user manually changes a color.
									this.plugin.settings.colorScheme = "custom";
									if (schemeDropdown) schemeDropdown.value = "custom";
									await this.plugin.saveSettings();
									this.plugin.redrawAll();
								})();
							});
						},
					})),
				],
			},
			{
				type: "group",
				heading: "Workouts",
				items: [
					{
						name: "Maximum heart rate",
						desc: "Your max heart rate in beats per minute, used to draw heart-rate zone bands on workout charts. Leave blank to skip zone bands. A common estimate is 220 minus your age.",
						render: (setting) => {
							setting.addText((text) =>
								text
									.setPlaceholder("190")
									.setValue(
										this.plugin.settings.maxHeartRate != null
											? String(this.plugin.settings.maxHeartRate)
											: ""
									)
									.onChange(async (value) => {
										const trimmed = value.trim();
										if (!trimmed) {
											this.plugin.settings.maxHeartRate = undefined;
										} else {
											const num = parseInt(trimmed, 10);
											if (Number.isFinite(num) && num > 0) {
												this.plugin.settings.maxHeartRate = num;
											}
										}
										await this.plugin.saveSettings();
										this.plugin.redrawAll();
									})
							);
						},
					},
					{
						name: "Show map tiles",
						desc: "Render workout maps with tile imagery (requires network). When off, the route is drawn as a polyline on a plain background.",
						render: (setting) => {
							setting.addToggle((toggle) =>
								toggle
									.setValue(this.plugin.settings.mapTilesEnabled)
									.onChange(async (value) => {
										this.plugin.settings.mapTilesEnabled = value;
										await this.plugin.saveSettings();
										this.plugin.redrawAll();
									})
							);
						},
					},
					{
						name: "Map tile URL",
						desc: "Leaflet tile URL template. Defaults to OpenStreetMap's standard tiles, which need no API key. Replace it to use another provider; update the attribution to match.",
						render: (setting) => {
							setting.addText((text) =>
								text
									.setPlaceholder(DEFAULT_SETTINGS.mapTileUrl)
									.setValue(this.plugin.settings.mapTileUrl)
									.onChange(async (value) => {
										this.plugin.settings.mapTileUrl =
											value.trim() || DEFAULT_SETTINGS.mapTileUrl;
										await this.plugin.saveSettings();
										this.plugin.redrawAll();
									})
							);
						},
					},
					{
						name: "Map attribution",
						desc: "Attribution string shown on the map. Required by most tile providers.",
						render: (setting) => {
							setting.addText((text) =>
								text
									.setPlaceholder(DEFAULT_SETTINGS.mapTileAttribution)
									.setValue(this.plugin.settings.mapTileAttribution)
									.onChange(async (value) => {
										this.plugin.settings.mapTileAttribution =
											value.trim() || DEFAULT_SETTINGS.mapTileAttribution;
										await this.plugin.saveSettings();
										this.plugin.redrawAll();
									})
							);
						},
					},
				],
			},
		];
	}
}
