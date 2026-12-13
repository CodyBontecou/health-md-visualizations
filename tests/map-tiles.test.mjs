import assert from "node:assert/strict";
import { after, test } from "node:test";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import esbuild from "esbuild";

let tempDir;
let modulePromise;

async function loadMapTiles() {
	if (modulePromise) return modulePromise;
	modulePromise = (async () => {
		tempDir = await mkdtemp(path.join(os.tmpdir(), "health-md-map-tiles-tests-"));
		const outfile = path.join(tempDir, "map-tiles.mjs");
		await esbuild.build({
			entryPoints: [path.join(process.cwd(), "src/map-tiles.ts")],
			bundle: true,
			platform: "node",
			format: "esm",
			outfile,
			logLevel: "silent",
		});
		return import(pathToFileURL(outfile).href);
	})();
	return modulePromise;
}

after(async () => {
	if (tempDir) await rm(tempDir, { recursive: true, force: true });
});

const RETIRED_CARTO_URL = "https://{s}.basemaps.cartocdn.com/rastertiles/voyager/{z}/{x}/{y}{r}.png";

test("default map tiles need no API key", async () => {
	const { DEFAULT_MAP_TILE_URL, DEFAULT_MAP_TILE_ATTRIBUTION } = await loadMapTiles();
	assert.equal(DEFAULT_MAP_TILE_URL, "https://tile.openstreetmap.org/{z}/{x}/{y}.png");
	assert.equal(DEFAULT_MAP_TILE_ATTRIBUTION, "© OpenStreetMap contributors");
});

test("saved retired CARTO default moves to OpenStreetMap", async () => {
	const { migrateRetiredMapTileDefaults, DEFAULT_MAP_TILE_URL, DEFAULT_MAP_TILE_ATTRIBUTION } =
		await loadMapTiles();
	const settings = {
		mapTileUrl: RETIRED_CARTO_URL,
		mapTileAttribution: "© OpenStreetMap contributors © CARTO",
	};
	assert.equal(migrateRetiredMapTileDefaults(settings), true);
	assert.deepEqual(settings, {
		mapTileUrl: DEFAULT_MAP_TILE_URL,
		mapTileAttribution: DEFAULT_MAP_TILE_ATTRIBUTION,
	});
});

test("custom attribution survives the retired URL migration", async () => {
	const { migrateRetiredMapTileDefaults, DEFAULT_MAP_TILE_URL } = await loadMapTiles();
	const settings = { mapTileUrl: RETIRED_CARTO_URL, mapTileAttribution: "My own credit" };
	assert.equal(migrateRetiredMapTileDefaults(settings), true);
	assert.deepEqual(settings, { mapTileUrl: DEFAULT_MAP_TILE_URL, mapTileAttribution: "My own credit" });
});

test("a user-chosen tile provider is kept", async () => {
	const { migrateRetiredMapTileDefaults } = await loadMapTiles();
	const settings = {
		mapTileUrl: "https://tiles.example.com/{z}/{x}/{y}.png?key=abc",
		mapTileAttribution: "© Example",
	};
	assert.equal(migrateRetiredMapTileDefaults(settings), false);
	assert.deepEqual(settings, {
		mapTileUrl: "https://tiles.example.com/{z}/{x}/{y}.png?key=abc",
		mapTileAttribution: "© Example",
	});
});
