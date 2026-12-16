import { useCallback, useRef, useState } from "react";
import { useLocale, useT } from "../../../core/i18n";

const STORAGE_KEY = "hydration.dailyIntake";
const RING_RADIUS = 37;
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

	const historyRef = useRef<number[]>([]);

	const persist = useCallback((next: number) => {
		try {
			localStorage.setItem(STORAGE_KEY, JSON.stringify({ date: getTodayStr(), count: next }));
		} catch (e) {
			console.warn("Failed to save hydration daily intake:", e);
		}
	}, []);

	const logAmount = useCallback(
		(amount: number) => {
			historyRef.current.push(amount);
			setIntake((prev) => {
				const next = Math.max(0, prev + amount);
				persist(next);
				return next;
			});
		},
		[persist],
	);

	const undo = useCallback(() => {
		const last = historyRef.current.pop() ?? 1;
		setIntake((prev) => {
			const next = Math.max(0, prev - last);
			persist(next);
			return next;
		});
	}, [persist]);

	return { intake, logAmount, undo };
}

function formatClockTime(timestamp: number, locale: string) {
	return new Intl.DateTimeFormat(locale, { hour: "numeric", minute: "2-digit" }).format(timestamp);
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
	const locale = useLocale();
	const running = !!deadline && !due;
	const paused = pausedRemaining !== null;

	const { intake, logAmount, undo } = useDailyWaterIntake();
	const safeGoal = Math.max(1, goal);
	const progressPct = Math.min(100, Math.max(0, Math.round((intake / safeGoal) * 100)));
	const dashOffset = RING_CIRCUMFERENCE * (1 - progressPct / 100);

	return (
		<div
			className="flex h-full items-center gap-6 px-4 py-2 select-none"
			data-due={due || undefined}
			onClick={(e) => e.stopPropagation()}
		>
			{/* Left: Circular Progress Ring */}
			<div className="relative grid size-22 flex-none place-items-center">
				<svg className="size-22 -rotate-90" viewBox="0 0 88 88" aria-hidden="true">
					<circle
						cx="44"
						cy="44"
						r={RING_RADIUS}
						strokeWidth="6"
						fill="transparent"
						className="stroke-black/10 dark:stroke-[#102736]"
					/>
					<circle
						cx="44"
						cy="44"
						r={RING_RADIUS}
						stroke="#38bdf8"
						strokeWidth="6"
						strokeDasharray={RING_CIRCUMFERENCE}
						strokeDashoffset={dashOffset}
						strokeLinecap="round"
						fill="transparent"
						className="transition-[stroke-dashoffset] duration-500 ease-out"
					/>
				</svg>
				<div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
					<span className="text-[26px]/[1] font-extrabold tracking-tight text-text tabular-nums">{intake}</span>
					<span className="mt-1 text-[9.5px] font-bold tracking-[0.06em] text-text-dim uppercase">GLASSES</span>
				</div>
			</div>

			{/* Right: Tracker Details & Controls */}
			<div className="flex min-w-0 flex-1 flex-col justify-center gap-0.5">
				{due ? (
					<span className="flex items-center gap-1.5 text-[15.5px]/[1.2] font-bold tracking-tight text-sky-500 dark:text-sky-400">
						<span className="size-2 rounded-full bg-sky-400 animate-pulse" />
						Time to drink water
					</span>
				) : (
					<span className="text-[15.5px]/[1.2] font-bold tracking-tight text-text">Hydration Tracker</span>
				)}

				<span className="text-[12.5px]/[1.35] font-medium text-text-dim tabular-nums">
					{t("hydration.glasses", { count: intake, total: goal })} ({progressPct}%)
				</span>

				<div className="flex items-center gap-2 text-[12px]/[1.35] font-medium text-text-dim">
					{due ? (
						<span className="text-sky-600 dark:text-sky-300">Take a sip and log it below</span>
					) : running && deadline ? (
						<>
							<span>Next reminder at {formatClockTime(deadline, locale)}</span>
							<button
								type="button"
								onClick={onPause}
								className="text-[11px] text-text-faint hover:text-text cursor-pointer"
							>
								{t("hydration.pause")}
							</button>
						</>
					) : paused ? (
						<>
							<span>{t("hydration.paused")}</span>
							<button
								type="button"
								onClick={onResume}
								className="text-[11px] font-semibold text-sky-500 dark:text-sky-400 hover:underline cursor-pointer"
							>
								{t("hydration.resume")}
							</button>
						</>
					) : (
						<>
							<span>Reminder off</span>
							<button
								type="button"
								onClick={onStart}
								className="text-[11px] font-semibold text-sky-500 dark:text-sky-400 hover:underline cursor-pointer"
							>
								{t("hydration.start")}
							</button>
						</>
					)}
				</div>

				<div className="mt-2 flex items-center gap-2">
					<button
						type="button"
						onClick={() => {
							logAmount(1);
							if (due) onConfirm();
						}}
						className="h-8.5 rounded-xl bg-[#a5b4fc] px-3.5 text-[12.5px] font-semibold text-[#0b1020] transition-opacity hover:opacity-90 active:scale-96 cursor-pointer"
					>
						+1 Glass
					</button>
					<button
						type="button"
						onClick={() => {
							logAmount(2);
							if (due) onConfirm();
						}}
						className="h-8.5 rounded-xl border border-hairline bg-black/8 dark:bg-white/[0.08] px-3.5 text-[12.5px] font-semibold text-text transition-colors hover:bg-black/12 dark:hover:bg-white/[0.13] active:scale-96 cursor-pointer"
					>
						+Bottle
					</button>
					{due ? (
						<button
							type="button"
							onClick={onSnooze}
							className="h-8.5 rounded-xl border border-hairline bg-black/6 dark:bg-white/[0.06] px-3 text-[12.5px] font-medium text-text-dim transition-colors hover:text-text active:scale-96 cursor-pointer"
						>
							{t("hydration.snooze.action")}
						</button>
					) : (
						<button
							type="button"
							disabled={intake <= 0}
							onClick={undo}
							className="h-8.5 rounded-xl border border-hairline bg-black/6 dark:bg-white/[0.06] px-3 text-[12.5px] font-medium text-text-dim transition-colors enabled:hover:text-text disabled:opacity-40 active:scale-96 cursor-pointer disabled:cursor-default"
						>
							Undo
						</button>
					)}
				</div>
			</div>
		</div>
	);
}
