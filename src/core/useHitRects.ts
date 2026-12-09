import { useEffect } from "react";
import { command, isTauri } from "./bridge";

const PAD = 6;
const IDLE_AFTER = 12;

/**
 * Keeps the backend informed about which parts of the transparent window are
 * interactive. Every element marked with `data-hit` counts; re-measures quickly
 * during animations and backs off to low frequency when resting.
 */
export function useHitRects() {
	useEffect(() => {
		if (!isTauri) return;
		let frame = 0;
		let still = 0;
		let raf = 0;
		let last = "";

		const wake = () => {
			still = 0;
		};

		const observer = new MutationObserver(wake);
		observer.observe(document.body, { childList: true, subtree: true });
		window.addEventListener("pointerenter", wake, true);
		window.addEventListener("pointerdown", wake, true);
		window.addEventListener("resize", wake);

		const tick = () => {
			raf = requestAnimationFrame(tick);
			const interval = still >= IDLE_AFTER ? 12 : 2;
			if (frame++ % interval !== 0) return;

			const rects: { x: number; y: number; width: number; height: number }[] = [];
			for (const el of document.querySelectorAll<HTMLElement>("[data-hit]")) {
				if (el.style.opacity === "0") continue;
				const r = el.getBoundingClientRect();
				if (r.width <= 0 || r.height <= 0 || r.bottom + PAD <= 0) continue;
				rects.push({
					x: Math.round(r.left - PAD),
					y: Math.round(Math.max(0, r.top - PAD)),
					width: Math.round(r.width + PAD * 2),
					height: Math.round(r.height + PAD * 2),
				});
			}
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
			cancelAnimationFrame(raf);
			observer.disconnect();
			window.removeEventListener("pointerenter", wake, true);
			window.removeEventListener("pointerdown", wake, true);
			window.removeEventListener("resize", wake);
		};
	}, []);
}
