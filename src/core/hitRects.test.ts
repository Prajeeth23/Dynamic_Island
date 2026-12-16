import { describe, expect, test } from "bun:test";
import { computeHitRects, HIT_IDLE_AFTER, HIT_PAD, MIN_TOP_HIT_HEIGHT, nextHitPollInterval } from "./hitRects";

describe("hitRects", () => {
	test("expands thin 8px top-edge idle notch to minimum 24px touch target", () => {
		const rects = computeHitRects([{ left: 300, top: 0, width: 150, height: 8, bottom: 8, hidden: false }]);
		expect(rects).toEqual([
			{
				x: 300 - HIT_PAD,
				y: 0,
				width: 150 + HIT_PAD * 2,
				height: MIN_TOP_HIT_HEIGHT,
			},
		]);
	});

	test("pads expanded panels and bubbles without shrinking taller targets", () => {
		const rects = computeHitRects([
			{ left: 120, top: 8, width: 560, height: 240, bottom: 248, hidden: false },
			{ left: 74, top: 8, width: 38, height: 38, bottom: 46, hidden: false },
		]);
		expect(rects).toEqual([
			{ x: 112, y: 0, width: 576, height: 256 },
			{ x: 66, y: 0, width: 54, height: 54 },
		]);
	});

	test("drops hidden, zero-sized, or off-screen boxes", () => {
		const rects = computeHitRects([
			{ left: 100, top: 0, width: 150, height: 30, bottom: 30, hidden: true },
			{ left: 100, top: 0, width: 0, height: 30, bottom: 30, hidden: false },
			{ left: 100, top: -60, width: 150, height: 30, bottom: -30, hidden: false },
		]);
		expect(rects).toEqual([]);
	});

	test("nextHitPollInterval runs every frame while active and backs off once idle", () => {
		expect(nextHitPollInterval(0)).toBe(1);
		expect(nextHitPollInterval(HIT_IDLE_AFTER - 1)).toBe(1);
		expect(nextHitPollInterval(HIT_IDLE_AFTER)).toBe(6);
	});
});
