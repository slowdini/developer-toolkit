export type Run = { id: string; interval: number | null };

const MIN_INTERVAL_MS = 1_000;

export function scheduleRun(run: Run): number {
	if (run.interval === null) {
		throw new Error(`run ${run.id} has no interval`);
	}
	return parseWindow(run);
}

function parseWindow(run: Run): number {
	const interval = run.interval as number;
	return Math.max(interval * 2, MIN_INTERVAL_MS);
}

export function describeRun(run: Run): string {
	return run.interval === null
		? `${run.id}: unscheduled`
		: `${run.id}: every ${run.interval}ms`;
}
