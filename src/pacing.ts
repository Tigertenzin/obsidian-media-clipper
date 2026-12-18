import { GoodreadsBlocked } from "./providers/goodreads";

/**
 * Pacing for Goodreads during bulk runs only (single notes aren't affected).
 *
 * Goodreads has no published limit; its bot protection reacts to bursts. So bulk runs:
 *  - space book-page requests out more (a few seconds, with some randomness);
 *  - keep searches at their usual pace (searches haven't been the ones blocked);
 *  - when a block shows up, pause for a while and retry, waiting longer each time;
 *  - after the last pause still blocked, skip the remaining Goodreads notes so they can be run again later.
 */
export interface PacerOptions {
	cancelled: () => boolean;
	/** Shown to the user while waiting out a block; null clears it. */
	notice?: (msg: string | null) => void;
	/** Gap between book pages: base + random extra (ms). */
	pageGap?: number;
	pageJitter?: number;
	searchGap?: number;
	/** Pauses after a block, longest last (ms). */
	cooldowns?: number[];
}

export class GoodreadsSkipped extends Error {
	constructor() {
		super("Skipped: Goodreads kept blocking requests. Run the bulk update again later for these notes.");
	}
}

export class GoodreadsPacer {
	private last = 0;
	private strikes = 0;
	gaveUp = false;
	private pageGap: number;
	private pageJitter: number;
	private searchGap: number;
	private cooldowns: number[];

	constructor(private opts: PacerOptions) {
		this.pageGap = opts.pageGap ?? 3000;
		this.pageJitter = opts.pageJitter ?? 2000;
		this.searchGap = opts.searchGap ?? 800;
		this.cooldowns = opts.cooldowns ?? [2 * 60_000, 5 * 60_000, 10 * 60_000];
	}

	/** Runs a Goodreads request with spacing before it and cool-downs on blocks. */
	async run<T>(kind: "page" | "search", fn: () => Promise<T>): Promise<T> {
		for (;;) {
			if (this.gaveUp) throw new GoodreadsSkipped();
			const gap = kind === "page" ? this.pageGap + Math.random() * this.pageJitter : this.searchGap;
			await this.sleep(this.last + gap - Date.now());
			if (this.opts.cancelled()) throw new Error("Stopped");
			try {
				const v = await fn();
				this.strikes = 0;
				return v;
			} catch (e) {
				if (!(e instanceof GoodreadsBlocked)) throw e;
				if (this.strikes >= this.cooldowns.length) {
					this.gaveUp = true;
					this.opts.notice?.("Goodreads is still blocking, so the remaining Goodreads notes are skipped.");
					throw new GoodreadsSkipped();
				}
				const ms = this.cooldowns[this.strikes++];
				const until = new Date(Date.now() + ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
				this.opts.notice?.(`Goodreads is blocking requests. Pausing until about ${until}, then carrying on (pause ${this.strikes} of ${this.cooldowns.length}).`);
				await this.sleep(ms);
				this.opts.notice?.(null);
			} finally {
				this.last = Date.now();
			}
		}
	}

	/** Sleeps in short steps so "Stop" takes effect quickly. */
	private async sleep(ms: number) {
		const end = Date.now() + ms;
		while (Date.now() < end && !this.opts.cancelled()) await new Promise((r) => setTimeout(r, Math.min(500, end - Date.now())));
	}
}
