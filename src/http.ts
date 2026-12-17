import { requestUrl } from "obsidian";

export class HttpError extends Error {
	constructor(public status: number, public url: string, public body: string) {
		super(`HTTP ${status} from ${new URL(url).host}`);
	}
}

export interface HttpOptions {
	url: string;
	method?: string;
	headers?: Record<string, string>;
	body?: string;
	contentType?: string;
}

export interface HttpResponse {
	status: number;
	text: string;
	json: any;
}

/**
 * Obsidian's requestUrl runs outside the browser sandbox, so APIs without CORS
 * headers (IGDB, Twitch, Goodreads) work on both desktop and mobile.
 */
export async function http(opts: HttpOptions): Promise<HttpResponse> {
	const res = await requestUrl({
		url: opts.url,
		method: opts.method ?? "GET",
		headers: opts.headers,
		body: opts.body,
		contentType: opts.contentType,
		throw: false,
	});
	if (res.status >= 400) throw new HttpError(res.status, opts.url, safeText(res));
	let parsed: any = undefined;
	let parsedDone = false;
	return {
		status: res.status,
		text: res.text,
		get json() {
			if (!parsedDone) {
				parsed = JSON.parse(res.text);
				parsedDone = true;
			}
			return parsed;
		},
	};
}

export async function httpBinary(url: string): Promise<{ data: ArrayBuffer; contentType: string }> {
	const res = await requestUrl({ url, throw: false });
	if (res.status >= 400) throw new HttpError(res.status, url, "");
	const ct = res.headers["content-type"] ?? res.headers["Content-Type"] ?? "";
	return { data: res.arrayBuffer, contentType: ct };
}

function safeText(res: { text: string }): string {
	try {
		return res.text.slice(0, 500);
	} catch {
		return "";
	}
}
