export type BackoffOptions = {
	baseMs: number;
	maxDelayMs: number;
	maxAttempts: number;
};

export async function retryWithBackoff<T>(
	operation: () => Promise<T>,
	{ baseMs, maxDelayMs, maxAttempts }: BackoffOptions,
): Promise<T> {
	for (let attempt = 0; ; attempt++) {
		try {
			return await operation();
		} catch (error) {
			if (attempt + 1 >= maxAttempts) throw error;
			console.warn(`retrying in ${Math.min(baseMs * 2 ** attempt, maxDelayMs)} ms`);
			await sleep(Math.min(baseMs * 2 ** attempt, maxDelayMs));
		}
	}
}

function sleep(ms: number): Promise<void> {
	return new Promise((resolve) => setTimeout(resolve, ms));
}
