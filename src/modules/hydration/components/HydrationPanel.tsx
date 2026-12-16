import { CheckIcon, DropletIcon, MinusIcon, PauseIcon, PlayIcon, PlusIcon, RotateCcwIcon } from "lucide-react";
import { useCallback, useState } from "react";
import { cn } from "../../../core/cn";
import { useT } from "../../../core/i18n";
import { useNow } from "../../ai-agents/common/format";

const STORAGE_KEY = "hydration.dailyIntake";

function getTodayStr() {
	const d = new Date();
	const y = d.getFullYear();
	const m = String(d.getMonth() + 1).padStart(2, "0");
	const day = String(d.getDate()).padStart(2, "0");
	return `${y}-${m}-${day}`;
}

function useDailyWaterIntake() {
	const [intake, setIntake] = useState<number>(() => {
		try {
			const raw = localStorage.getItem(STORAGE_KEY);
			if (raw) {
				const parsed = JSON.parse(raw);
				if (parsed && parsed.date === getTodayStr() && typeof parsed.count === "number") {
					return parsed.count;
				}
			}
		} catch (e) {
			console.warn("Failed to read hydration daily intake:", e);
		}
		return 0;
	});

	const persist = useCallback((next: number) => {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify({ date: getTodayStr(), count: next }));
		} catch (e) {
			console.warn("Failed to save hydration daily intake:", e);
		}
	}, []);

	const addGlass = useCallback(
		(delta = 1) => {
			setIntake((prev) => {
				const next = Math.max(0, prev + delta);
				persist(next);
				return next;
			});
		},
		[persist],
	);

	return { intake, addGlass };
}

function remainingLabel(deadline: number, now: number) {
	const seconds = Math.max(0, Math.ceil((deadline - now) / 1000));
	const hours = Math.floor(seconds / 3600);
	const minutes = Math.floor((seconds % 3600) / 60);
	const rest = String(seconds % 60).padStart(2, "0");
	return hours ? `${hours}:${String(minutes).padStart(2, "0")}:${rest}` : `${minutes}:${rest}`;
}

export function HydrationPanel({
	deadline,
	pausedRemaining,
	due,
	goal = 8,
	onConfirm,
	onSnooze,
	onStart,
	onResume,
	onPause,
}: {
	deadline: number | null;
	pausedRemaining: number | null;
	due: boolean;
	goal?: number;
	onConfirm: () => void;
	onSnooze: () => void;
	onStart: () => void;
	onResume: () => void;
	onPause: () => void;
}) {
	const t = useT();
	const now = useNow(1000, !!deadline && !due);
	const running = !!deadline && !due;
	const paused = pausedRemaining !== null;
	const pausedLabel = pausedRemaining === null ? null : remainingLabel(Date.now() + pausedRemaining, Date.now());

	const { intake, addGlass } = useDailyWaterIntake();
	const progressPct = Math.min(100, Math.max(0, Math.round((intake / Math.max(1, goal)) * 100)));

	const handleConfirm = () => {
		addGlass(1);
		onConfirm();
	};

	const secondaryBtn =
		"flex h-8.5 items-center gap-1.5 rounded-xl border border-hairline bg-card px-3 text-[12px] font-medium text-text-dim transition-colors hover:text-text active:scale-97 cursor-pointer";
	const secondaryIconBtn =
		"grid size-8.5 place-items-center rounded-xl border border-hairline bg-card text-text-dim transition-colors hover:text-text active:scale-97 cursor-pointer";
	const primaryBtn =
		"flex h-8.5 items-center gap-1.5 rounded-xl bg-text px-3.5 text-[12px] font-semibold text-island transition-opacity hover:opacity-90 active:scale-97 cursor-pointer";

	return (
		<div
			className="flex h-full items-center justify-between gap-4 px-2 select-none"
			data-due={due || undefined}
			onClick={(e) => e.stopPropagation()}
		>
			{/* Left: Classic Icon Tile */}
			<div
				className={cn(
					"grid size-11 flex-none place-items-center rounded-xl border border-hairline bg-card transition-colors",
					due ? "text-text" : "text-text-dim",
				)}
			>
				<DropletIcon size={20} strokeWidth={1.9} />
			</div>

			{/* Center: Status, Countdown & Classic Progress/Stepper */}
			<div className="flex min-w-0 flex-1 flex-col justify-center gap-1">
				<span className="text-[11.5px] font-medium text-text-dim">
					{due ? t("hydration.reminder") : paused ? t("hydration.paused") : t("hydration.next")}
				</span>

				<div className="flex items-baseline gap-2.5">
					<span className="text-[22px]/[1.15] font-semibold tracking-tight text-text tabular-nums">
						{due
							? t("hydration.titleDue")
							: running
								? remainingLabel(deadline, now)
								: (pausedLabel ?? t("hydration.paused"))}
					</span>
					<span className="whitespace-nowrap text-[12px] font-medium text-text-dim tabular-nums">
						{t("hydration.glasses", { count: intake, total: goal })}
					</span>
				</div>

				<div className="mt-0.5 flex items-center gap-2">
					<div className="h-1 w-40 overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
						<div
							className="h-full rounded-full bg-text/75 transition-[width] duration-300 ease-out"
							style={{ width: `${progressPct}%` }}
						/>
					</div>

					<div className="flex items-center gap-1">
						<button
							type="button"
							disabled={intake <= 0}
							onClick={() => addGlass(-1)}
							title="Remove 1 glass"
							className="grid size-5.5 place-items-center rounded-md border border-hairline bg-card text-text-dim transition-colors enabled:hover:text-text disabled:opacity-35 cursor-pointer disabled:cursor-default"
						>
							<MinusIcon size={11} strokeWidth={2.2} />
						</button>
						<button
							type="button"
							onClick={() => addGlass(1)}
							title={t("hydration.logGlass")}
							className="grid size-5.5 place-items-center rounded-md border border-hairline bg-card text-text-dim transition-colors hover:text-text cursor-pointer"
						>
							<PlusIcon size={11} strokeWidth={2.2} />
						</button>
					</div>
				</div>
			</div>

			{/* Right: Classic Monochrome Action Controls */}
			<div className="flex flex-none items-center gap-2">
				{due ? (
					<>
						<button type="button" onClick={onSnooze} className={secondaryBtn}>
							{t("hydration.snooze.action")}
						</button>
						<button type="button" onClick={handleConfirm} className={primaryBtn}>
							<CheckIcon size={13} strokeWidth={2.5} />
							<span>{t("hydration.confirm")}</span>
						</button>
					</>
				) : running ? (
					<>
						<button type="button" onClick={onStart} title={t("hydration.reset")} className={secondaryIconBtn}>
							<RotateCcwIcon size={13} />
						</button>
						<button type="button" onClick={onPause} className={secondaryBtn}>
							<PauseIcon size={12} fill="currentColor" />
							<span>{t("hydration.pause")}</span>
						</button>
					</>
				) : paused ? (
					<>
						<button type="button" onClick={onStart} title={t("hydration.reset")} className={secondaryIconBtn}>
							<RotateCcwIcon size={13} />
						</button>
						<button type="button" onClick={onResume} className={primaryBtn}>
							<PlayIcon size={12} fill="currentColor" />
							<span>{t("hydration.resume")}</span>
						</button>
					</>
				) : (
					<button type="button" onClick={onStart} className={primaryBtn}>
						<PlayIcon size={12} fill="currentColor" />
						<span>{t("hydration.start")}</span>
					</button>
				)}
			</div>
		</div>
	);
}
