import { describe, expect, test } from "bun:test";
import { createHoverController, type HoverEnv, type HoverOptions, RESIZE_OUT_DELAY } from "./hoverState";

function createFakeClock() {
	let time = 1_000;
	let nextId = 1;
	const timers = new Map<number, { at: number; fn: () => void }>();

	const env: HoverEnv = {
		now: () => time,
		setTimeout: (fn, ms) => {
			const id = nextId++;
			timers.set(id, { at: time + ms, fn });
			return id;
		},
		clearTimeout: (id) => {
			if (id !== undefined) timers.delete(id);
		},
	};

	const advance = (ms: number) => {
		const target = time + ms;
		while (true) {
			let earliest: { id: number; at: number; fn: () => void } | undefined;
			for (const [id, t] of timers) {
				if (t.at <= target && (!earliest || t.at < earliest.at)) {
					earliest = { id, ...t };
				}
			}
			if (!earliest) break;
			timers.delete(earliest.id);
			time = earliest.at;
			earliest.fn();
		}
		time = target;
	};

	return { env, advance };
}

function setup(overrides: Partial<HoverOptions> = {}) {
	const clock = createFakeClock();
	let open = false;
	let pinned = false;
	let opens = 0;
	let closes = 0;

	const ctl = createHoverController(
		{
			expandOnHover: true,
			collapseOnLeave: true,
			onOpen: () => {
				opens++;
			},
			onClose: () => {
				closes++;
			},
			...overrides,
		},
		{
			onOpenState: (v) => {
				open = v;
			},
			onPinnedState: (v) => {
				pinned = v;
			},
		},
		clock.env,
	);

	return {
		ctl,
		clock,
		isOpen: () => open,
		isPinned: () => pinned,
		counts: () => ({ opens, closes }),
	};
}

describe("hoverState", () => {
	test("opens immediately when hoverInDelay is 0 and closes after leave delay", () => {
		const { ctl, clock, isOpen, counts } = setup();
		ctl.onPointer(true);
		expect(isOpen()).toBe(true);
		expect(counts()).toEqual({ opens: 1, closes: 0 });

		ctl.onPointer(false);
		expect(isOpen()).toBe(true);
		clock.advance(149);
		expect(isOpen()).toBe(true);
		clock.advance(1);
		expect(isOpen()).toBe(false);
		expect(counts()).toEqual({ opens: 1, closes: 1 });
	});

	test("cancels delayed hover open when pointer leaves early", () => {
		const { ctl, clock, isOpen, counts } = setup({ hoverInDelay: 150 });
		ctl.onPointer(true);
		clock.advance(80);
		expect(isOpen()).toBe(false);

		ctl.onPointer(false);
		clock.advance(200);
		expect(isOpen()).toBe(false);
		expect(counts()).toEqual({ opens: 0, closes: 0 });
	});

	test("cancels pending collapse when pointer re-enters before leave delay", () => {
		const { ctl, clock, isOpen, counts } = setup({ hoverOutDelay: 150 });
		ctl.onPointer(true);
		ctl.onPointer(false);
		clock.advance(100);
		ctl.onPointer(true);
		clock.advance(200);
		expect(isOpen()).toBe(true);
		expect(counts()).toEqual({ opens: 1, closes: 0 });
	});

	test("onPressOutside dismisses immediately in both leave and clickOutside modes", () => {
		const leaveMode = setup({ collapseOnLeave: true });
		leaveMode.ctl.onPointer(true);
		expect(leaveMode.isOpen()).toBe(true);
		leaveMode.ctl.onPressOutside();
		expect(leaveMode.isOpen()).toBe(false);

		const clickMode = setup({ expandOnHover: false, collapseOnLeave: false });
		clickMode.ctl.expand();
		expect(clickMode.isOpen()).toBe(true);
		clickMode.ctl.onPressOutside();
		expect(clickMode.isOpen()).toBe(false);
	});

	test("pin, holds, and drag lock protect open state against leave and outside presses", () => {
		const { ctl, clock, isOpen, isPinned } = setup();
		ctl.onPointer(true);
		ctl.setPin(true);
		expect(isPinned()).toBe(true);

		ctl.onPointer(false);
		ctl.onPressOutside();
		clock.advance(500);
		expect(isOpen()).toBe(true);

		ctl.setPin(false);
		clock.advance(150);
		expect(isOpen()).toBe(false);

		// keepOpen hold & explicit collapse
		ctl.expand();
		ctl.keepOpen(true, "ask");
		ctl.onPressOutside();
		expect(isOpen()).toBe(true);
		ctl.collapse();
		expect(isOpen()).toBe(false);
		expect(isPinned()).toBe(false);
	});

	test("expectResize grants resize grace delay then reverts to normal leave delay", () => {
		const { ctl, clock, isOpen } = setup({ hoverOutDelay: 150 });
		ctl.onPointer(true);
		ctl.expectResize();
		ctl.onPointer(false);

		clock.advance(150);
		expect(isOpen()).toBe(true);
		clock.advance(RESIZE_OUT_DELAY - 150);
		expect(isOpen()).toBe(false);

		// After grace window expires, normal hoverOutDelay applies again
		clock.advance(1000);
		ctl.onPointer(true);
		ctl.onPointer(false);
		clock.advance(150);
		expect(isOpen()).toBe(false);
	});

	test("lockHover preserves state while dragging and reconciles pointer on release", () => {
		const { ctl, clock, isOpen } = setup();
		ctl.onPointer(true);
		ctl.lockHover(true);
		ctl.onPointer(false);
		ctl.onPressOutside();
		clock.advance(500);
		expect(isOpen()).toBe(true);

		ctl.lockHover(false);
		clock.advance(150);
		expect(isOpen()).toBe(false);
	});
});
