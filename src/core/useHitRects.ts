import { listen } from "@tauri-apps/api/event";
import { useEffect } from "react";
import { command, isTauri } from "./bridge";
import { computeHitRects, type HitBox, nextHitPollInterval } from "./hitRects";

/**
 * Keeps the backend informed about which parts of the transparent window are
 * interactive. Every element marked with `data-hit` counts; tracks every
 * animation frame while active and backs off when settled, waking immediately
 * on touch, pointer, resize, or DOM changes.
 */
export function useHitRects() {
	useEffect(() => {
		if (!isTauri) return;
		let frame = 0;
		let still = 0;
		let raf = 0;
		let last = "";
		let cancelled = false;
		let unlistenHover: (() => void) | undefined;

		const wake = () => {
			still = 0;
			frame = 0;
		};

		const resizeObserver = new ResizeObserver(wake);
		const observeHits = () => {
			resizeObserver.disconnect();
			for (const el of document.querySelectorAll<HTMLElement>("[data-hit]")) {
				resizeObserver.observe(el);
			}
		};
		observeHits();

		const mutationObserver = new MutationObserver(() => {
			observeHits();
			wake();
		});
		mutationObserver.observe(document.body, { childList: true, subtree: true });

		window.addEventListener("pointerenter", wake, true);
		window.addEventListener("pointerdown", wake, true);
		window.addEventListener("touchstart", wake, { capture: true, passive: true });
		window.addEventListener("resize", wake);
		listen("island://hover", wake)
			.then((fn) => {
				if (cancelled) fn();
				else unlistenHover = fn;
			})
			.catch(() => {});

		const tick = () => {
			raf = requestAnimationFrame(tick);
			const interval = nextHitPollInterval(still);
			if (frame++ % interval !== 0) return;

			const boxes: HitBox[] = [];
			for (const el of document.querySelectorAll<HTMLElement>("[data-hit]")) {
				const r = el.getBoundingClientRect();
				boxes.push({
					left: r.left,
					top: r.top,
					width: r.width,
					height: r.height,
					bottom: r.bottom,
					hidden: el.style.opacity === "0",
				});
			}
			const rects = computeHitRects(boxes);
			const key = JSON.stringify(rects);
			if (key !== last) {
				last = key;
				still = 0;
				command("set_hit_rects", { rects });
			} else {
				still++;
			}
		};
		raf = requestAnimationFrame(tick);
		return () => {
			cancelled = true;
			cancelAnimationFrame(raf);
			unlistenHover?.();
			resizeObserver.disconnect();
			mutationObserver.disconnect();
			window.removeEventListener("pointerenter", wake, true);
			window.removeEventListener("pointerdown", wake, true);
			window.removeEventListener("touchstart", wake, true);
			window.removeEventListener("resize", wake);
		};
	}, []);
}
