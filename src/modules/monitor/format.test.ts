import { describe, expect, test } from "bun:test";
import { formatGb, formatGbValue, formatRate, formatUptime, GIB } from "./format";

describe("monitor formatters", () => {
	test("formatGbValue and formatGb format to one decimal place", () => {
		expect(formatGbValue(0, "en-US")).toBe("0.0");
		expect(formatGbValue(10.44 * GIB, "en-US")).toBe("10.4");
		expect(formatGb(16 * GIB, "en-US")).toBe("16.0 GB");
		expect(formatGb(-500, "en-US")).toBe("0.0 GB");
	});

	test("formatRate scales B/s through GB/s cleanly", () => {
		expect(formatRate(0, "en-US")).toBe("0 B/s");
		expect(formatRate(512, "en-US")).toBe("512 B/s");
		expect(formatRate(1536, "en-US")).toBe("1.5 KB/s");
		expect(formatRate(12.4 * 1024 * 1024, "en-US")).toBe("12.4 MB/s");
		expect(formatRate(2.5 * GIB, "en-US")).toBe("2.5 GB/s");
	});

	test("formatUptime formats minutes, hours, and days", () => {
		expect(formatUptime(-10)).toBe("0m");
		expect(formatUptime(720)).toBe("12m");
		expect(formatUptime(5 * 3600 + 18 * 60)).toBe("5h 18m");
		expect(formatUptime(2 * 86400 + 4 * 3600)).toBe("2d 4h");
	});
});
