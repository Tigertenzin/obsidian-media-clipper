/**
 * Turns a template file (frontmatter + body) into a finished note.
 *
 * Frontmatter is handled line by line rather than through a YAML parser, so templates
 * can write `genre: {{genres}}` without quoting. Each top-level property is rendered and
 * re-emitted with a proper YAML type:
 *   - a value that is just {{expression}} keeps the expression's type (list, number...)
 *   - a property written as a list (`[a, b]` or `- a` lines) stays a list, with list values flattened in
 *   - empty values are written as `key:` so Obsidian shows an empty property
 */
import { render, renderValue, Scope, stringify } from "./engine";

export interface RenderedNote {
	frontmatter: string;
	body: string;
	text: string;
}

export function splitFrontmatter(src: string): { fm: string | null; body: string } {
	const m = src.match(/^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/);
	if (!m) return { fm: null, body: src };
	return { fm: m[1], body: src.slice(m[0].length) };
}

interface Prop {
	key: string;
	/** Raw inline value after "key:", or null if the value is a block list. */
	inline: string;
	items: string[];
	isList: boolean;
	/** Lines we don't understand (nested maps...) are passed through rendered as text. */
	raw?: string;
}

function parseProps(fm: string): Prop[] {
	const props: Prop[] = [];
	let cur: Prop | null = null;
	for (const line of fm.split(/\r?\n/)) {
		const top = line.match(/^([^\s#][^:]*?):(?:\s+(.*)|\s*)$/);
		if (top) {
			const inline = (top[2] ?? "").trim();
			const flow = inline.match(/^\[(.*)\]$/);
			cur = { key: top[1].trim(), inline, items: [], isList: !!flow };
			if (flow) cur.items = splitFlow(flow[1]);
			props.push(cur);
			continue;
		}
		const item = line.match(/^\s+-\s?(.*)$/);
		if (item && cur && !cur.inline) {
			cur.isList = true;
			cur.items.push(item[1].trim());
			continue;
		}
		if (!line.trim()) continue;
		// Something more complex: keep it verbatim on the current prop.
		if (cur) cur.raw = (cur.raw ?? `${cur.key}:${cur.inline ? " " + cur.inline : ""}`) + "\n" + line;
		else props.push({ key: "", inline: "", items: [], isList: false, raw: line });
	}
	return props;
}

/** Split "a, b, {{x|join:", "}}" on commas outside quotes and {{ }}. */
function splitFlow(s: string): string[] {
	const out: string[] = [];
	let cur = "";
	let depth = 0;
	let quote: string | null = null;
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (quote) {
			if (c === quote) quote = null;
			cur += c;
		} else if (c === '"' || c === "'") {
			quote = c;
			cur += c;
		} else if (s.startsWith("{{", i)) {
			depth++;
			cur += "{{";
			i++;
		} else if (s.startsWith("}}", i)) {
			depth--;
			cur += "}}";
			i++;
		} else if (c === "," && depth === 0) {
			out.push(cur.trim());
			cur = "";
		} else cur += c;
	}
	if (cur.trim()) out.push(cur.trim());
	return out;
}

function unquoteYaml(s: string): string {
	if (s.length >= 2 && s[0] === '"' && s.endsWith('"')) {
		try {
			return JSON.parse(s);
		} catch {
			return s.slice(1, -1);
		}
	}
	if (s.length >= 2 && s[0] === "'" && s.endsWith("'")) return s.slice(1, -1).replace(/''/g, "'");
	return s;
}

function flatten(v: unknown): unknown[] {
	if (Array.isArray(v)) return v.flatMap(flatten);
	if (v == null || v === "") return [];
	return [v];
}

export function yamlScalar(v: unknown): string {
	if (v == null || v === "") return "";
	if (typeof v === "number") return Number.isFinite(v) ? String(v) : "";
	if (typeof v === "boolean") return String(v);
	const s = typeof v === "string" ? v : stringify(v);
	const needsQuote =
		/^[\s]|[\s]$/.test(s) ||
		/^[-?:,[\]{}#&*!|>'"%@`]/.test(s) ||
		/: |\s#|\n/.test(s) ||
		/^(true|false|null|yes|no|on|off|~)$/i.test(s) ||
		/^[-+]?(\d[\d_]*)?\.?\d+([eE][-+]?\d+)?$/.test(s) ||
		/^0x[0-9a-f]+$/i.test(s);
	return needsQuote ? JSON.stringify(s) : s;
}

function emit(key: string, value: unknown, forceList: boolean): string {
	const k = /^[\w-]+$/.test(key) ? key : JSON.stringify(key);
	if (forceList || Array.isArray(value)) {
		const items = [...new Set(flatten(value).map((x) => (typeof x === "number" ? x : stringify(x).trim())).filter((x) => x !== ""))];
		if (!items.length) return `${k}:`;
		return `${k}:\n` + items.map((x) => `  - ${yamlScalar(x)}`).join("\n");
	}
	if (typeof value === "string" && value.includes("\n")) {
		return `${k}: |-\n` + value.split("\n").map((l) => `  ${l}`).join("\n");
	}
	const s = yamlScalar(value);
	return s === "" ? `${k}:` : `${k}: ${s}`;
}

export function renderFrontmatter(fm: string, scope: Scope): string {
	const lines: string[] = [];
	for (const p of parseProps(fm)) {
		if (p.raw !== undefined) {
			lines.push(render(p.raw, scope));
			continue;
		}
		if (p.isList) {
			const values = p.items.map((it) => renderValue(unquoteYaml(it), scope));
			lines.push(emit(p.key, values, true));
		} else {
			lines.push(emit(p.key, renderValue(unquoteYaml(p.inline), scope), false));
		}
	}
	return lines.join("\n");
}

export function renderNote(template: string, scope: Scope): RenderedNote {
	const { fm, body } = splitFrontmatter(template);
	const frontmatter = fm === null ? "" : renderFrontmatter(fm, scope);
	const renderedBody = render(body, scope);
	const text = (frontmatter ? `---\n${frontmatter}\n---\n` : "") + renderedBody;
	return { frontmatter, body: renderedBody, text };
}
