import { DropletIcon } from "lucide-react";
import { cn } from "../../../core/cn";
import { useNow } from "../../ai-agents/common/format";

const R = 15;
const C = 2 * Math.PI * R;

function remainingLabel(deadline: number, now: number) {
	const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
	const hours = Math.floor(seconds / 3600);
	const minutes = Math.floor((seconds % 3600) / 60);
	const rest = String(seconds % 60).padStart(2, "0");
	if (hours) return `${hours}h${String(minutes).padStart(2, "0")}`;
	if (minutes >= 10) return `${Math.ceil(seconds / 60)}m`;
	return `${minutes}:${rest}`;
}

/** Persistent countdown ring shown in the ambient bubble slot. */
export function HydrationBubble({
	deadline,
	intervalMs,
	due,
}: {
	deadline: number | null;
	intervalMs?: number;
	due: boolean;
}) {
	const now = useNow(1000, !!deadline && !due);
	const progress = intervalMs && deadline && !due ? Math.max(0, Math.min(1, (deadline - now) / intervalMs)) : 1;
	const dash = progress * C;

	return (
		<span className={cn("relative grid size-8.5 place-items-center transition-opacity", due && "animate-pulse")}>
			<svg className="absolute inset-0 -rotate-90" viewBox="0 0 36 36" aria-hidden="true">
				<circle cx="18" cy="18" r={R} className="fill-none stroke-3 stroke-black/15 dark:stroke-white/15" />
				<circle
					cx="18"
					cy="18"
					r={R}
					className="fill-none stroke-3 [stroke-linecap:round] transition-[stroke-dasharray] duration-500 ease-out"
					stroke="#38bdf8"
					strokeDasharray={`${dash} ${C}`}
				/>
			</svg>
			{deadline && !due ? (
				<span className="text-[9.5px] font-bold tracking-[-0.03em] text-sky-600 dark:text-sky-300 tabular-nums">
					{remainingLabel(deadline, now)}
				</span>
			) : (
				<DropletIcon size={14} className="fill-sky-400/30 text-sky-400" />
			)}
		</span>
	);
}
