import { CheckIcon } from "lucide-react";
import { cn } from "../../../core/cn";
import type { PomodoroTimer } from "../types";

const R = 15;
const C = 2 * Math.PI * R;

function formatCompactTime(ms: number): string {
	const totalSec = Math.max(0, Math.ceil(ms / 1000));
	if (totalSec >= 600) {
		return `${Math.ceil(totalSec / 60)}m`;
	}
	const mins = Math.floor(totalSec / 60);
	const secs = String(totalSec % 60).padStart(2, "0");
	return `${mins}:${secs}`;
}

export function PomodoroBubble({ timer }: { timer: PomodoroTimer }) {
	const accent = timer.phase === "work" ? "#FF6358" : timer.phase === "longBreak" ? "#5E5CE6" : "#30D158";
	const progress = timer.total > 0 ? Math.max(0, Math.min(1, timer.remaining / timer.total)) : 0;
	const dash = (timer.done ? 1 : progress) * C;
	const paused = !timer.running && !timer.done;

	return (
		<span
			className={cn(
				"relative grid size-8.5 place-items-center transition-opacity",
				timer.done && "animate-pulse",
				paused && "opacity-60",
			)}
		>
			<svg className="absolute inset-0 -rotate-90" viewBox="0 0 36 36" aria-hidden>
				<circle cx="18" cy="18" r={R} className="fill-none stroke-3 stroke-black/15 dark:stroke-white/15" />
				<circle
					cx="18"
					cy="18"
					r={R}
					className="fill-none stroke-3 [stroke-linecap:round] transition-[stroke-dasharray] duration-500 ease-out"
					stroke={accent}
					strokeDasharray={`${dash} ${C}`}
				/>
			</svg>
			{timer.done ? (
				<CheckIcon size={14} strokeWidth={2.6} style={{ color: accent }} />
			) : (
				<span className="text-[9.5px] font-bold tracking-[-0.03em] text-text tabular-nums">
					{formatCompactTime(timer.remaining)}
				</span>
			)}
		</span>
	);
}
