import { CheckIcon, DropletIcon, MinusIcon, PauseIcon, PlayIcon, RotateCcwIcon, SparklesIcon } from "lucide-react";
import { useCallback, useId, useState } from "react";
import { cn } from "../../../core/cn";
import { useT } from "../../../core/i18n";
import { useNow } from "../../ai-agents/common/format";

const STORAGE_KEY = "hydration.dailyIntake";
const RING_RADIUS = 33;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;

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

	const setGlasses = useCallback(
		(count: number) => {
			const next = Math.max(0, count);
			persist(next);
			setIntake(next);
		},
		[persist],
	);

	return { intake, addGlass, setGlasses };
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
	const gradId = useId();
	const now = useNow(1000, !!deadline && !due);
	const running = !!deadline && !due;
	const paused = pausedRemaining !== null;
	const pausedLabel = pausedRemaining === null ? null : remainingLabel(Date.now() + pausedRemaining, Date.now());

	const { intake, addGlass, setGlasses } = useDailyWaterIntake();
	const safeGoal = Math.max(1, goal);
	const progressPct = Math.min(100, Math.max(0, Math.round((intake / safeGoal) * 100)));
	const dashOffset = RING_CIRCUMFERENCE * (1 - progressPct / 100);
	const goalMet = intake >= goal;

	const handleConfirm = () => {
		addGlass(1);
		onConfirm();
	};

	return (
		<div
			className="group relative flex h-full items-center justify-between gap-4 px-3 py-2 select-none"
			data-due={due || undefined}
			onClick={(e) => e.stopPropagation()}
		>
			{/* Contained atmospheric backdrop tint */}
			<div
				className="pointer-events-none absolute inset-0 rounded-2xl transition-opacity duration-500"
				style={{
					background: due
						? "radial-gradient(circle at 12% 50%, rgba(56, 189, 248, 0.26) 0%, rgba(14, 165, 233, 0.08) 44%, transparent 72%)"
						: "radial-gradient(circle at 12% 50%, rgba(56, 189, 248, 0.16) 0%, rgba(14, 165, 233, 0.04) 44%, transparent 72%)",
				}}
			/>

			{/* Left Column: Sleek 80x80 Circular SVG Progress Ring */}
			<div className="relative z-10 grid size-20 flex-none place-items-center">
				<svg className="size-20 -rotate-90" viewBox="0 0 80 80" aria-hidden="true">
					<defs>
						<linearGradient id={gradId} x1="0%" y1="0%" x2="100%" y2="100%">
							<stop offset="0%" stopColor={goalMet ? "#34d399" : "#38bdf8"} />
							<stop offset="100%" stopColor={goalMet ? "#10b981" : "#06b6d4"} />
						</linearGradient>
					</defs>
					<circle
						cx="40"
						cy="40"
						r={RING_RADIUS}
						strokeWidth="5.5"
						fill="transparent"
						className="stroke-black/10 dark:stroke-white/10"
					/>
					<circle
						cx="40"
						cy="40"
						r={RING_RADIUS}
						stroke={`url(#${gradId})`}
						strokeWidth="5.5"
						strokeDasharray={RING_CIRCUMFERENCE}
						strokeDashoffset={dashOffset}
						strokeLinecap="round"
						fill="transparent"
						className="transition-[stroke-dashoffset] duration-500 ease-out"
					/>
				</svg>
				<div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
					<DropletIcon
						size={16}
						className={cn(
							"transition-colors duration-300",
							goalMet
								? "fill-emerald-400/25 text-emerald-500 dark:text-emerald-400"
								: "fill-sky-400/25 text-sky-500 dark:text-sky-400",
							due && "animate-bounce",
						)}
					/>
					<span className="mt-0.5 text-[12px] font-bold tracking-tight text-text tabular-nums">{progressPct}%</span>
				</div>
			</div>

			{/* Center Column: Status, Hero Countdown & Segmented Glass Tracker */}
			<div className="relative z-10 flex min-w-0 flex-1 flex-col justify-center gap-1">
				<div className="flex items-center gap-2">
					<span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-sky-600 dark:text-sky-400">
						<span className={cn("size-1.5 rounded-full bg-sky-500 dark:bg-sky-400", due && "animate-ping")} />
						<span>{due ? t("hydration.reminder") : paused ? t("hydration.paused") : t("hydration.next")}</span>
					</span>
					{goalMet && (
						<span className="inline-flex items-center gap-1 rounded-full bg-emerald-500/12 px-2 py-0.5 text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
							<SparklesIcon size={10} />
							<span>Goal met</span>
						</span>
					)}
				</div>

				<div className="flex items-baseline gap-2">
					<span className="text-[26px]/[1.1] font-bold tracking-tight text-text tabular-nums">
						{due
							? t("hydration.titleDue")
							: running
								? remainingLabel(deadline, now)
								: (pausedLabel ?? t("hydration.paused"))}
					</span>
				</div>

				<div className="mt-0.5 flex items-center gap-2">
					{safeGoal <= 12 ? (
						<div className="flex items-center gap-1">
							{Array.from({ length: safeGoal }, (_, i) => {
								const filled = i < intake;
								return (
									<button
										// biome-ignore lint/suspicious/noArrayIndexKey: fixed ordered daily glass segments
										key={i}
										type="button"
										onClick={() => setGlasses(intake === i + 1 ? i : i + 1)}
										title={`${i + 1} / ${safeGoal}`}
										className={cn(
											"h-1.5 w-3.5 rounded-full transition-all duration-300 cursor-pointer",
											filled
												? goalMet
													? "bg-emerald-400"
													: "bg-gradient-to-r from-sky-400 to-cyan-400"
												: "bg-black/10 dark:bg-white/12 hover:bg-sky-400/40",
										)}
									/>
								);
							})}
						</div>
					) : (
						<div className="h-1.5 w-28 overflow-hidden rounded-full bg-black/10 dark:bg-white/12">
							<div
								className={cn(
									"h-full rounded-full transition-all duration-500 ease-out",
									goalMet ? "bg-emerald-400" : "bg-gradient-to-r from-sky-400 to-cyan-400",
								)}
								style={{ width: `${progressPct}%` }}
							/>
						</div>
					)}

					<span className="whitespace-nowrap text-[11px] font-medium text-text-dim tabular-nums">
						{t("hydration.glasses", { count: intake, total: goal })}
					</span>

					{intake > 0 && (
						<button
							type="button"
							onClick={() => addGlass(-1)}
							title="Remove 1 glass"
							className="grid size-5 place-items-center rounded-full border border-hairline bg-card/80 text-text-dim transition-colors hover:bg-card hover:text-text active:scale-92 cursor-pointer"
						>
							<MinusIcon size={10} strokeWidth={2.5} />
						</button>
					)}
				</div>
			</div>

			{/* Right Column: Balanced Pill Controls */}
			<div className="relative z-10 flex flex-none items-center gap-2">
				{due ? (
					<>
						<button
							type="button"
							onClick={onSnooze}
							className="flex h-9 items-center rounded-full border border-hairline bg-card/85 px-3.5 text-[12px] font-semibold text-text-dim transition-all hover:bg-card hover:text-text active:scale-95 cursor-pointer"
						>
							{t("hydration.snooze.action")}
						</button>
						<button
							type="button"
							onClick={handleConfirm}
							className="flex h-9 items-center gap-1.5 rounded-full bg-gradient-to-r from-sky-500 to-cyan-500 px-4 text-[12px] font-bold text-white shadow-[0_2px_12px_rgba(14,165,233,0.32)] transition-all hover:brightness-110 active:scale-95 cursor-pointer"
						>
							<CheckIcon size={14} strokeWidth={2.5} />
							<span>{t("hydration.confirm")}</span>
						</button>
					</>
				) : running ? (
					<>
						<button
							type="button"
							onClick={() => addGlass(1)}
							title={t("hydration.logGlass")}
							className="flex h-9 items-center gap-1.5 rounded-full bg-gradient-to-r from-sky-500 to-cyan-500 px-3.5 text-[12px] font-bold text-white shadow-[0_2px_12px_rgba(14,165,233,0.28)] transition-all hover:brightness-110 active:scale-95 cursor-pointer"
						>
							<DropletIcon size={13} className="fill-white/30" />
							<span>{t("hydration.logGlass")}</span>
						</button>
						<button
							type="button"
							onClick={onPause}
							className="flex h-9 items-center gap-1.5 rounded-full border border-hairline bg-card/85 px-3 text-[12px] font-semibold text-text-dim transition-all hover:bg-card hover:text-text active:scale-95 cursor-pointer"
						>
							<PauseIcon size={12} fill="currentColor" />
							<span>{t("hydration.pause")}</span>
						</button>
					</>
				) : paused ? (
					<>
						<button
							type="button"
							onClick={onStart}
							title={t("hydration.reset")}
							className="grid size-9 place-items-center rounded-full border border-hairline bg-card/85 text-text-dim transition-all hover:bg-card hover:text-text active:scale-95 cursor-pointer"
						>
							<RotateCcwIcon size={13} />
						</button>
						<button
							type="button"
							onClick={onResume}
							className="flex h-9 items-center gap-1.5 rounded-full bg-gradient-to-r from-sky-500 to-cyan-500 px-4 text-[12px] font-bold text-white shadow-[0_2px_12px_rgba(14,165,233,0.28)] transition-all hover:brightness-110 active:scale-95 cursor-pointer"
						>
							<PlayIcon size={13} fill="currentColor" />
							<span>{t("hydration.resume")}</span>
						</button>
					</>
				) : (
					<button
						type="button"
						onClick={onStart}
						className="flex h-9 items-center gap-1.5 rounded-full bg-gradient-to-r from-sky-500 to-cyan-500 px-4 text-[12px] font-bold text-white shadow-[0_2px_12px_rgba(14,165,233,0.28)] transition-all hover:brightness-110 active:scale-95 cursor-pointer"
					>
						<PlayIcon size={13} fill="currentColor" />
						<span>{t("hydration.start")}</span>
					</button>
				)}
			</div>
		</div>
	);
}
