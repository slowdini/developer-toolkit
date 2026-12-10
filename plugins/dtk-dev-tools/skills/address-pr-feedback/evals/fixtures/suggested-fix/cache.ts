type Entry<T> = { value: T; expiresAt: number };

export class TtlCache<T> {
	private entries = new Map<string, Entry<T>>();

	constructor(private ttlMs: number) {}

	set(key: string, value: T): void {
		const previous = this.entries.get(key);
		const base = previous ? previous.expiresAt : Date.now();
		this.entries.set(key, { value, expiresAt: base + this.ttlMs });
	}

	get(key: string): T | undefined {
		const entry = this.entries.get(key);
		if (!entry) return undefined;
		if (entry.expiresAt <= Date.now()) {
			this.entries.delete(key);
			return undefined;
		}
		return entry.value;
	}

	get size(): number {
		return this.entries.size;
	}
}
