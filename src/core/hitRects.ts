export const HIT_PAD = 8;
export const MIN_TOP_HIT_HEIGHT = 24;
export const HIT_IDLE_AFTER = 18;

export interface HitBox {
	left: number;
	top: number;
	width: number;
	height: number;
	bottom: number;
	hidden: boolean;
}

export interface HitRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

/**
 * Computes padded interactive rects for the transparent overlay window.
 * Gives thin top-edge idle pills (`8px` tall) a minimum `24px` touch/hover
 * target so tapping or touching the notch never misses or flickers.
 */
export function computeHitRects(boxes: HitBox[]): HitRect[] {
	const rects: HitRect[] = [];
	for (const b of boxes) {
		if (b.hidden || b.width <= 0 || b.height <= 0 || b.bottom + HIT_PAD <= 0) continue;
		const paddedHeight = Math.round(b.height + HIT_PAD * 2);
		const height = b.top <= 4 ? Math.max(paddedHeight, MIN_TOP_HIT_HEIGHT) : paddedHeight;
		rects.push({
			x: Math.round(b.left - HIT_PAD),
			y: Math.round(Math.max(0, b.top - HIT_PAD)),
			width: Math.round(b.width + HIT_PAD * 2),
			height,
		});
	}
	return rects;
}

/** Full 60fps tracking during motion, backing off to 10Hz only once settled. */
export function nextHitPollInterval(stillFrames: number): number {
	return stillFrames >= HIT_IDLE_AFTER ? 6 : 1;
}
