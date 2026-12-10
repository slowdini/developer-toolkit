import { formatDate, formatMoney } from "./format";

export type Line = { label: string; cents: number };

export function total(lines: Line[]): number {
	return lines.reduce((sum, line) => sum + line.cents, 0);
}

export function summary(lines: Line[]): string {
	return `${lines.length} lines, ${formatMoney(total(lines))}`;
}
