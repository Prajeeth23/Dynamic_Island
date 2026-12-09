export const GIB = 1024 ** 3;

export function formatGbValue(bytes: number, locale: string): string {
	const gb = Math.max(0, bytes) / GIB;
	return new Intl.NumberFormat(locale, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(gb);
}

export function formatGb(bytes: number, locale: string): string {
	return `${formatGbValue(bytes, locale)} GB`;
}

export function formatRate(bytesPerSec: number, locale: string): string {
	const units = ["B/s", "KB/s", "MB/s", "GB/s"];
	let v = Math.max(0, bytesPerSec);
	let u = 0;
	while (v >= 1000 && u < units.length - 1) {
		v /= 1024;
		u++;
	}
	return `${new Intl.NumberFormat(locale, { maximumFractionDigits: v >= 100 || u === 0 ? 0 : 1 }).format(v)} ${units[u]}`;
}

export function formatUptime(seconds: number): string {
	const totalMins = Math.max(0, Math.floor(seconds / 60));
	const days = Math.floor(totalMins / 1440);
	const hours = Math.floor((totalMins % 1440) / 60);
	const mins = totalMins % 60;
	if (days > 0) return `${days}d ${hours}h`;
	if (hours > 0) return `${hours}h ${mins}m`;
	return `${mins}m`;
}
