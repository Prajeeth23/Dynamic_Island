import { Divider } from "../../../components/ui/card";
import { useT } from "../../../core/i18n";
import { useSetting } from "../../../core/settings";
import { SegmentedRow } from "../../../settings/components/SegmentedRow";
import { SliderRow } from "../../../settings/components/SliderRow";
import { systemMonitorSettings } from "../settings";

const POLL_OPTIONS = [
	{ value: 1, label: "1s" },
	{ value: 2, label: "2s" },
	{ value: 3, label: "3s" },
	{ value: 5, label: "5s" },
];

export function MonitorSettings() {
	const t = useT();
	const alerts = useSetting(systemMonitorSettings.alerts);
	const pollRate = useSetting(systemMonitorSettings.pollRate);
	const cpuThreshold = useSetting(systemMonitorSettings.cpuThreshold);
	const ramThreshold = useSetting(systemMonitorSettings.ramThreshold);

	return (
		<>
			<SegmentedRow
				def={systemMonitorSettings.pollRate}
				value={pollRate}
				options={POLL_OPTIONS}
				label={t(systemMonitorSettings.pollRate.label)}
				desc={t(systemMonitorSettings.pollRate.description)}
			/>
			<Divider />
			<SliderRow
				def={systemMonitorSettings.cpuThreshold}
				value={cpuThreshold}
				min={50}
				max={100}
				step={5}
				unit="%"
				label={t(systemMonitorSettings.cpuThreshold.label)}
				desc={t(systemMonitorSettings.cpuThreshold.description)}
				disabled={!alerts}
			/>
			<Divider />
			<SliderRow
				def={systemMonitorSettings.ramThreshold}
				value={ramThreshold}
				min={50}
				max={100}
				step={5}
				unit="%"
				label={t(systemMonitorSettings.ramThreshold.label)}
				desc={t(systemMonitorSettings.ramThreshold.description)}
				disabled={!alerts}
			/>
		</>
	);
}
