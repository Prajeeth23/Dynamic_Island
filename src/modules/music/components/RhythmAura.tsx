import { AnimatePresence, motion } from "motion/react";
import type { CSSProperties } from "react";
import { useAppearance } from "../../../core/appearance";
import { useSetting } from "../../../core/settings";
import { normalizeMediaSession } from "../core/MediaSessionNormalizer";
import { useAccentColor } from "../hooks/useAccentColor";
import { useMusic } from "../hooks/useMusic";
import { getProviderDefinition } from "../providers/registry";
import { musicSettings } from "../settings";
import { useMusicTheme } from "../themes/theme.provider";

/**
 * Ambient Rhythm Aura: A soft, breathing radial glow blooming behind
 * the dynamic island onto the desktop, rendered without a Gaussian blur filter
 * and animated on the GPU compositor thread.
 */
export function RhythmAura() {
	const { music } = useMusic();
	const look = useAppearance();
	const ambientEnabled = useSetting(musicSettings.ambientGlow);
	const glowSetting = useSetting(musicSettings.glowIntensity) || "vibrant";
	const accent = useAccentColor(music?.thumbnail);
	const theme = useMusicTheme();

	const isPlaying = !!music?.playing && !!music.title;
	const showAura = ambientEnabled && glowSetting !== "off" && isPlaying;

	const session = normalizeMediaSession(music, 0);
	const provider = getProviderDefinition(session?.source.providerId ?? "generic");
	const glowColor = accent || (provider.id !== "generic" ? provider.brandColor : theme.accentPrimary) || "#007aff";

	const isLight = look.theme === "light" || look.theme === "glass-light";

	// Scale opacity multiplier according to user glow preference and theme contrast
	const baseOpacity =
		glowSetting === "subtle"
			? isLight
				? 0.1
				: 0.2
			: glowSetting === "immersive"
				? isLight
					? 0.28
					: 0.55
				: isLight
					? 0.18
					: 0.36;

	const prefersReducedMotion =
		typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;

	return (
		<AnimatePresence>
			{showAura && (
				<motion.div
					key={`rhythm-aura-${music.title}`}
					className="pointer-events-none absolute -inset-6 -z-20 rounded-[inherit] will-change-[transform,opacity]"
					style={{ opacity: baseOpacity }}
					initial={{ opacity: 0, scale: 0.96 }}
					animate={{ opacity: baseOpacity, scale: 1, transition: { duration: 0.25 } }}
					exit={{ opacity: 0, scale: 0.96, transition: { duration: 0.2 } }}
				>
					<div
						className={
							prefersReducedMotion
								? "size-full rounded-[inherit]"
								: "size-full rounded-[inherit] animate-[rhythm-breathe_2.8s_ease-in-out_infinite] will-change-[transform,opacity]"
						}
						style={
							{
								"--aura-min": 0.82,
								"--aura-max": 1,
								background: `radial-gradient(circle at 50% 42%, ${glowColor} 0%, color-mix(in srgb, ${glowColor} 40%, transparent) 38%, transparent 72%)`,
							} as CSSProperties
						}
					/>
				</motion.div>
			)}
		</AnimatePresence>
	);
}
