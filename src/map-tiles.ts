/**
 * Default workout-map tile source and migration away from retired defaults.
 *
 * CARTO's basemap endpoints started answering keyless requests with
 * "API KEY REQUIRED" watermark tiles, so the plugin's former default left
 * workout maps blank behind the route. OpenStreetMap's standard tiles need no
 * key; their usage policy requires the attribution below.
 */

export const DEFAULT_MAP_TILE_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
export const DEFAULT_MAP_TILE_ATTRIBUTION = "© OpenStreetMap contributors";

/** Former plugin defaults, replaced when found in saved settings. */
const RETIRED_DEFAULT_TILE_URLS = new Set([
	"https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png",
]);
const RETIRED_DEFAULT_ATTRIBUTIONS = new Set(["© OpenStreetMap contributors © CARTO"]);

export interface MapTileSettings {
	mapTileUrl: string;
	mapTileAttribution: string;
}

/**
 * Replace a saved tile URL that is one of the plugin's retired defaults.
 * A URL the user chose themselves is kept, along with its attribution.
 * Returns true when the settings changed.
 */
export function migrateRetiredMapTileDefaults(settings: MapTileSettings): boolean {
	if (!RETIRED_DEFAULT_TILE_URLS.has(settings.mapTileUrl.trim())) return false;
	settings.mapTileUrl = DEFAULT_MAP_TILE_URL;
	if (RETIRED_DEFAULT_ATTRIBUTIONS.has(settings.mapTileAttribution.trim())) {
		settings.mapTileAttribution = DEFAULT_MAP_TILE_ATTRIBUTION;
	}
	return true;
}
