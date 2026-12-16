export const HOVER_IN_DELAY = 0;
export const HOVER_OUT_DELAY = 150;
/**
 * Switching tabs can shrink the island out from under the pointer: for this
 * long after a resize, leaving waits {@link RESIZE_OUT_DELAY} instead.
 */
export const RESIZE_GRACE_MS = 900;
export const RESIZE_OUT_DELAY = 420;
const PIN_HOLD = "pin";

export interface HoverOptions {
	expandOnHover: boolean;
	collapseOnLeave: boolean;
	hoverInDelay?: number;
	hoverOutDelay?: number;
	onOpen: () => void;
	onClose: () => void;
}

export interface HoverEnv {
	now: () => number;
	setTimeout: (fn: () => void, ms: number) => number;
	clearTimeout: (id: number | undefined) => void;
}

const defaultEnv: HoverEnv = {
	now: () => Date.now(),
	setTimeout: (fn, ms) => window.setTimeout(fn, ms),
	clearTimeout: (id) => window.clearTimeout(id),
};

export interface HoverCallbacks {
	onOpenState: (open: boolean) => void;
	onPinnedState: (pinned: boolean) => void;
}

/**
 * Framework-agnostic state machine driving island hover, click-to-open,
 * outside-tap/click collapse, pin, drag locks, and resize grace delays.
 */
export function createHoverController(
	initialOptions: HoverOptions,
	callbacks: HoverCallbacks,
	env: HoverEnv = defaultEnv,
) {
	let options = initialOptions;
	let open = false;
	let pinned = false;
	let timer: number | undefined;
	let pointerInside = false;
	let locked = false;
	const holds = new Set<string>();
	let resizedAt = 0;

	const transition = (inside: boolean, immediate = false) => {
		env.clearTimeout(timer);
		timer = undefined;
		if (inside === open) return;

		const apply = () => {
			timer = undefined;
			open = inside;
			callbacks.onOpenState(inside);
			if (inside) options.onOpen();
			else options.onClose();
		};

		const inDelay = options.hoverInDelay ?? HOVER_IN_DELAY;
		const outDelay = options.hoverOutDelay ?? HOVER_OUT_DELAY;
		const justResized = env.now() - resizedAt < RESIZE_GRACE_MS;
		const delay = immediate ? 0 : inside ? inDelay : justResized ? RESIZE_OUT_DELAY : outDelay;

		if (delay <= 0) return apply();
		timer = env.setTimeout(apply, delay);
	};

	const reconcile = () => {
		if (locked || holds.size > 0) return;
		if (!pointerInside) {
			if (options.collapseOnLeave) transition(false);
		} else if (!open && options.expandOnHover) {
			transition(true);
		}
	};

	return {
		updateOptions(next: HoverOptions) {
			options = next;
		},
		onPointer(inside: boolean) {
			pointerInside = inside;
			if (locked || holds.size > 0) return;
			if (inside ? options.expandOnHover : options.collapseOnLeave) transition(inside);
			else {
				env.clearTimeout(timer);
				timer = undefined;
			}
		},
		lockHover(on: boolean) {
			locked = on;
			if (on) {
				env.clearTimeout(timer);
				timer = undefined;
				return;
			}
			reconcile();
		},
		keepOpen(on: boolean, reason = "default") {
			if (on) holds.add(reason);
			else holds.delete(reason);
			if (locked || holds.size > 0) {
				env.clearTimeout(timer);
				timer = undefined;
			} else {
				reconcile();
			}
		},
		expectResize() {
			resizedAt = env.now();
		},
		expand() {
			transition(true, true);
		},
		collapse() {
			holds.clear();
			pinned = false;
			callbacks.onPinnedState(false);
			transition(false, true);
		},
		onPressOutside() {
			if (locked || holds.size > 0) return;
			transition(false, true);
		},
		setPin(on: boolean) {
			pinned = on;
			callbacks.onPinnedState(on);
			if (on) holds.add(PIN_HOLD);
			else holds.delete(PIN_HOLD);
			if (locked || holds.size > 0) {
				env.clearTimeout(timer);
				timer = undefined;
			} else {
				reconcile();
			}
		},
		dispose() {
			env.clearTimeout(timer);
			timer = undefined;
		},
		getState() {
			return { open, pinned, pointerInside, locked, holds: holds.size };
		},
	};
}
