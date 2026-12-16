import { describe, expect, test } from "bun:test";
import { isBrowserShortForm, musicActivityKey } from "./filter";
import type { MusicState } from "./hooks/useMusic";

function makeMusic(overrides: Partial<MusicState> = {}): MusicState {
	return {
		available: true,
		playing: true,
		title: "Test Track",
		artist: "Test Artist",
		album: "",
		appId: "Spotify.exe",
		appName: "Spotify",
		positionMs: 0,
		positionAt: 0,
		durationMs: 210_000,
		thumbnail: null,
		canNext: true,
		canPrevious: true,
		youtubeId: null,
		volume: null,
		appVolume: null,
		appIcon: null,
		appDevice: null,
		...overrides,
	};
}

describe("music short-form filtering", () => {
	test("detects browser short-form videos by duration or metadata", () => {
		expect(isBrowserShortForm(makeMusic({ appId: "chrome.exe", appName: "Google Chrome", durationMs: 32_000 }))).toBe(
			true,
		);
		expect(
			isBrowserShortForm(
				makeMusic({ appId: "msedge.exe", appName: "Edge", title: "Funny Cat #Shorts", durationMs: 0 }),
			),
		).toBe(true);
		expect(
			isBrowserShortForm(makeMusic({ appId: "firefox.exe", appName: "Firefox", artist: "TikTok", durationMs: 0 })),
		).toBe(true);
		const ig = makeMusic({ appId: "chrome.exe", appName: "Google Chrome", title: "Instagram", durationMs: 0 });
		expect(isBrowserShortForm(ig)).toBe(true);
		expect(musicActivityKey(ig, true)).toBeUndefined();
	});

	test("keeps normal browser videos and native music apps", () => {
		expect(isBrowserShortForm(makeMusic({ appId: "chrome.exe", appName: "Chrome", durationMs: 240_000 }))).toBe(false);
		expect(isBrowserShortForm(makeMusic({ appId: "Spotify.exe", appName: "Spotify", durationMs: 45_000 }))).toBe(false);
		expect(isBrowserShortForm(undefined)).toBe(false);
	});

	test("musicActivityKey respects autoExpand, playback state, and short-form suppression", () => {
		const track = makeMusic();
		const reel = makeMusic({ appId: "chrome.exe", appName: "Chrome", durationMs: 25_000 });

		expect(musicActivityKey(track, false)).toBeUndefined();
		expect(musicActivityKey(track, true)).toBe("Test Track|Test Artist");
		expect(musicActivityKey(makeMusic({ playing: false }), true)).toBeUndefined();
		expect(musicActivityKey(makeMusic({ title: "   " }), true)).toBeUndefined();
		expect(musicActivityKey(reel, true)).toBeUndefined();
	});
});
