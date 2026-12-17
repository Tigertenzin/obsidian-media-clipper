import { moment } from "obsidian";
import { htmlToMd, safeFileName, stripHtml } from "../util";

type Filter = (value: unknown, args: string[]) => unknown;

const str = (v: unknown): string => {
	if (v == null) return "";
	if (Array.isArray(v)) return v.map(str).filter(Boolean).join(", ");
	return String(v);
};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : v == null || v === "" ? [] : [v]);
const mapEach = (v: unknown, fn: (s: string) => unknown) => (Array.isArray(v) ? v.map((x) => fn(str(x))) : fn(str(v)));

/** "/pattern/flags" → RegExp, otherwise null. */
function asRegex(s: string): RegExp | null {
	const m = s.match(/^\/([\s\S]+)\/([gimsuy]*)$/);
	if (!m) return null;
	try {
		return new RegExp(m[1], m[2]);
	} catch {
		return null;
	}
}

export const FILTERS: Record<string, Filter> = {
	// ---- lists
	join: (v, [sep = ", "]) => arr(v).map(str).filter(Boolean).join(sep),
	split: (v, [sep = ","]) => {
		const re = asRegex(sep);
		return str(v)
			.split(re ?? sep)
			.map((s) => s.trim())
			.filter(Boolean);
	},
	first: (v) => (Array.isArray(v) ? v[0] : v),
	last: (v) => (Array.isArray(v) ? v[v.length - 1] : v),
	slice: (v, [a, b]) => {
		const start = a === undefined || a === "" ? undefined : Number(a);
		const end = b === undefined || b === "" ? undefined : Number(b);
		return Array.isArray(v) ? v.slice(start, end) : str(v).slice(start, end);
	},
	length: (v) => (Array.isArray(v) ? v.length : str(v).length),
	count: (v) => (Array.isArray(v) ? v.length : str(v).length),
	unique: (v) => [...new Set(arr(v).map(str))],
	list: (v) => arr(v).map((x) => `- ${str(x)}`).join("\n"),
	numbered: (v) => arr(v).map((x, i) => `${i + 1}. ${str(x)}`).join("\n"),
	wikilink: (v) => mapEach(v, (s) => (s ? `[[${s}]]` : "")),
	link: (v, [text]) => mapEach(v, (s) => (s ? `[${text ?? s}](${s})` : "")),
	image: (v, [alt = ""]) => mapEach(v, (s) => (s ? `![${alt}](${s})` : "")),
	tag: (v, [prefix = ""]) => mapEach(v, (s) => (s ? `#${prefix}${s.replace(/\s+/g, "-")}` : "")),
	wrap: (v, [before = "", after = ""]) => mapEach(v, (s) => (s ? `${before}${s}${after}` : "")),

	// ---- text
	trim: (v) => mapEach(v, (s) => s.trim()),
	lower: (v) => mapEach(v, (s) => s.toLowerCase()),
	upper: (v) => mapEach(v, (s) => s.toUpperCase()),
	capitalize: (v) => mapEach(v, (s) => s.charAt(0).toUpperCase() + s.slice(1).toLowerCase()),
	title: (v) => mapEach(v, (s) => s.replace(/\b\w/g, (c) => c.toUpperCase())),
	// replace:"a":"b"  or several pairs: replace:"a":"b":"c":"d"  ("/regex/flags" allowed)
	replace: (v, args) => {
		return mapEach(v, (s) => {
			for (let i = 0; i < args.length; i += 2) {
				const search = args[i];
				const repl = args[i + 1] ?? "";
				const re = asRegex(search);
				s = re ? s.replace(re, repl) : s.split(search).join(repl);
			}
			return s;
		});
	},
	truncate: (v, [n = "100", ell = "…"]) => mapEach(v, (s) => (s.length > Number(n) ? s.slice(0, Number(n)).trimEnd() + ell : s)),
	safe_name: (v) => mapEach(v, safeFileName),
	strip_tags: (v) => mapEach(v, stripHtml),
	markdown: (v) => mapEach(v, htmlToMd),
	blockquote: (v) => mapEach(v, (s) => s.split("\n").map((l) => `> ${l}`).join("\n")),
	callout: (v, [type = "info", title = ""]) =>
		mapEach(v, (s) => `> [!${type}]${title ? " " + title : ""}\n` + s.split("\n").map((l) => `> ${l}`).join("\n")),
	default: (v, [fallback = ""]) => (v == null || v === "" || (Array.isArray(v) && !v.length) ? fallback : v),
	string: (v) => str(v),

	// ---- numbers & dates
	number: (v) => {
		const n = Number(str(v).replace(/[^0-9.-]/g, ""));
		return str(v) === "" || Number.isNaN(n) ? null : n;
	},
	round: (v, [places = "0"]) => {
		const n = Number(v);
		if (v == null || v === "" || Number.isNaN(n)) return v;
		const f = 10 ** Number(places);
		return Math.round(n * f) / f;
	},
	calc: (v, [op = ""]) => {
		const n = Number(v);
		const m = op.trim().match(/^([+\-*/^]|\*\*)\s*(-?[\d.]+)$/);
		if (v == null || v === "" || Number.isNaN(n) || !m) return v;
		const x = Number(m[2]);
		switch (m[1]) {
			case "+":
				return n + x;
			case "-":
				return n - x;
			case "*":
				return n * x;
			case "/":
				return n / x;
			default:
				return n ** x;
		}
	},
	date: (v, [fmt = "YYYY-MM-DD", inputFmt]) => {
		if (v == null || v === "") return "";
		const d = inputFmt ? moment(str(v), inputFmt) : moment(str(v));
		return d.isValid() ? d.format(fmt) : str(v);
	},
};

export function applyFilter(name: string, value: unknown, args: string[]): unknown {
	const f = FILTERS[name];
	if (!f) throw new Error(`Template: unknown filter "${name}"`);
	return f(value, args);
}
