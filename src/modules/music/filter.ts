import type { MusicState } from "./hooks/useMusic";

const BROWSER_RE = /\b(chrome|msedge|edge|firefox|brave|opera|vivaldi|arc|waterfox|zen|browser)\b/i;
const SHORT_FORM_RE = /\b(reel|reels|shorts|tiktok|instagram)\b/i;
const SHORT_FORM_MAX_MS = 90_000;

/**
 * Returns true when browser playback looks like short-form social media
 * (Instagram Reels, YouTube Shorts, TikTok) so scrolling feeds neither pops up
 * the expanded card nor hijacks the compact notch pill.
 */
export function isBrowserShortForm(music: MusicState | undefined): boolean {
	if (!music?.available) return false;
	const source = `${music.appId} ${music.appName}`;
	if (!BROWSER_RE.test(source)) return false;
	const isShortDuration = music.durationMs > 0 && music.durationMs < SHORT_FORM_MAX_MS;
	const isShortMeta = SHORT_FORM_RE.test(`${music.title} ${music.artist} ${music.album}`);
	return isShortDuration || isShortMeta;
}

/**
 * Computes the activity key used by `usePeek` to briefly pop open the music
 * card on track changes.
 */
export function musicActivityKey(music: MusicState | undefined, autoExpand: boolean): string | undefined {
	if (!autoExpand || !music?.playing || !music.title.trim() || isBrowserShortForm(music)) return undefined;
	return `${music.title}|${music.artist}`;
}
