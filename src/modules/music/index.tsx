import { MusicIcon } from "lucide-react";
/**
 * Music module — Universal Adaptive Media Experience Engine.
 * Supports Spotify, YouTube Music, Apple Music, and any other player exposed
 * through the Windows SMTC media transport controls.
 */
import { useSetting } from "../../core/settings";
import type { IslandModule, ModuleView } from "../../core/types";
import { Artwork } from "./components/Artwork";
import { MusicCompactLeft, MusicCompactRight, MusicIdleLeft, MusicIdleRight } from "./components/MusicCompact";
import { MusicPanel } from "./components/MusicPanel";
import { SpotifySettings } from "./components/SpotifySettings";
import { useAccentColor } from "./hooks/useAccentColor";
import { type MusicState, useMusic } from "./hooks/useMusic";
import { musicSettings, musicToggleSettings } from "./settings";

const BROWSER_RE = /\b(chrome|msedge|edge|firefox|brave|opera|vivaldi|arc|waterfox|zen|browser)\b/i;
const SHORT_FORM_RE = /\b(reel|reels|shorts|tiktok)\b/i;
const SHORT_FORM_MAX_MS = 90_000;

/**
 * Computes the activity key used by `usePeek` to briefly pop open the music
 * card on track changes. Returns `undefined` when auto-expand is off or when
 * browser playback looks like short-form reels/shorts so scrolling feeds
 * never spams popups.
 */
export function musicActivityKey(music: MusicState | undefined, autoExpand: boolean): string | undefined {
	if (!autoExpand || !music?.playing || !music.title.trim()) return undefined;
	const source = `${music.appId} ${music.appName}`;
	const isBrowser = BROWSER_RE.test(source);
	if (isBrowser) {
		const isShortDuration = music.durationMs > 0 && music.durationMs < SHORT_FORM_MAX_MS;
		const isShortMeta = SHORT_FORM_RE.test(`${music.title} ${music.artist} ${music.album}`);
		if (isShortDuration || isShortMeta) return undefined;
	}
	return `${music.title}|${music.artist}`;
}

export const musicModule: IslandModule = {
	id: "music",
	title: "music.title",
	settingsIcon: <MusicIcon size={15} />,
	settings: musicToggleSettings,
	SettingsSection: SpotifySettings,
	useView(): ModuleView {
		const { music, active } = useMusic();
		const accent = useAccentColor(music?.thumbnail);
		const autoExpand = useSetting(musicSettings.autoExpand);
		const showVisualizer = useSetting(musicSettings.visualizer);

		return {
			active,
			priority: music?.playing ? 50 : 10,
			accent: accent || "#007aff",
			icon: <Artwork src={music?.thumbnail} size={22} radius={11} />,
			compact: music
				? {
						left: <MusicCompactLeft music={music} />,
						right: <MusicCompactRight music={music} accent={accent} showVisualizer={showVisualizer} />,
						width: 340,
					}
				: {
						left: <MusicIdleLeft />,
						right: <MusicIdleRight />,
						width: 180,
					},
			expanded: <MusicPanel music={music} accent={accent} showVisualizer={showVisualizer} />,
			expandedSize: { width: 560, height: 188 },
			activityKey: musicActivityKey(music, autoExpand),
		};
	},
};
