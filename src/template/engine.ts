/**
 * A small template engine using Obsidian Web Clipper syntax:
 *   {{variable}}  {{variable|filter|filter:"arg"}}  {{list[0]}}  {{obj.key}}  {{"literal"}}
 *   {% if cond %}...{% elseif cond %}...{% else %}...{% endif %}
 *   {% for item in list %}...{% endfor %}
 * Rendering a value that is only one {{expression}} returns the raw value (array, number...),
 * which lets frontmatter keep real YAML types.
 */
import { applyFilter } from "./filters";

export type Scope = Record<string, unknown>;

type Node =
	| { kind: "text"; text: string }
	| { kind: "expr"; expr: string }
	| { kind: "if"; branches: { cond: string | null; body: Node[] }[] }
	| { kind: "for"; name: string; list: string; body: Node[] };

const TOKEN = /\{\{([\s\S]*?)\}\}|\{%-?\s*([\s\S]*?)\s*-?%\}/g;

export function parse(src: string): Node[] {
	// Block tags alone on a line take the whole line (indent + newline) with them.
	src = src.replace(/^[ \t]*(\{%[\s\S]*?%\})[ \t]*\r?\n/gm, "$1");

	const root: Node[] = [];
	const stack: { node: Node | null; body: Node[] }[] = [{ node: null, body: root }];
	const top = () => stack[stack.length - 1];
	let last = 0;
	let m: RegExpExecArray | null;
	TOKEN.lastIndex = 0;
	while ((m = TOKEN.exec(src))) {
		if (m.index > last) top().body.push({ kind: "text", text: src.slice(last, m.index) });
		last = TOKEN.lastIndex;
		if (m[1] !== undefined) {
			top().body.push({ kind: "expr", expr: m[1].trim() });
			continue;
		}
		const tag = m[2].trim();
		const [word, ...rest] = tag.split(/\s+/);
		const arg = rest.join(" ");
		if (word === "if") {
			const node: Node = { kind: "if", branches: [{ cond: arg, body: [] }] };
			top().body.push(node);
			stack.push({ node, body: node.branches[0].body });
		} else if (word === "elseif" || word === "elif" || word === "else") {
			const frame = top();
			if (frame.node?.kind !== "if") throw new Error(`Template: {% ${word} %} without {% if %}`);
			const branch = { cond: word === "else" ? null : arg, body: [] as Node[] };
			frame.node.branches.push(branch);
			frame.body = branch.body;
		} else if (word === "endif") {
			if (top().node?.kind !== "if") throw new Error("Template: {% endif %} without {% if %}");
			stack.pop();
		} else if (word === "for") {
			const fm = arg.match(/^(\w+)\s+in\s+(.+)$/);
			if (!fm) throw new Error(`Template: bad for loop "${tag}"`);
			const node: Node = { kind: "for", name: fm[1], list: fm[2], body: [] };
			top().body.push(node);
			stack.push({ node, body: node.body });
		} else if (word === "endfor") {
			if (top().node?.kind !== "for") throw new Error("Template: {% endfor %} without {% for %}");
			stack.pop();
		} else {
			throw new Error(`Template: unknown tag {% ${word} %}`);
		}
	}
	if (last < src.length) top().body.push({ kind: "text", text: src.slice(last) });
	if (stack.length > 1) throw new Error("Template: missing {% endif %} or {% endfor %}");
	return root;
}

/** Render to a string. Arrays become "a, b", null becomes "". */
export function render(src: string, scope: Scope): string {
	return renderNodes(parse(src), scope);
}

/** Like render, but a lone {{expression}} keeps its raw type. */
export function renderValue(src: string, scope: Scope): unknown {
	const lone = src.trim().match(/^\{\{([\s\S]*?)\}\}$/);
	if (lone && !lone[1].includes("}}")) return evalExpr(lone[1].trim(), scope);
	return render(src, scope);
}

function renderNodes(nodes: Node[], scope: Scope): string {
	let out = "";
	for (const n of nodes) {
		if (n.kind === "text") out += n.text;
		else if (n.kind === "expr") out += stringify(evalExpr(n.expr, scope));
		else if (n.kind === "if") {
			const hit = n.branches.find((b) => b.cond === null || truthy(evalCond(b.cond, scope)));
			if (hit) out += renderNodes(hit.body, scope);
		} else {
			const list = evalExpr(n.list, scope);
			const items = Array.isArray(list) ? list : list == null || list === "" ? [] : [list];
			items.forEach((item, i) => {
				out += renderNodes(n.body, { ...scope, [n.name]: item, loop: { index: i + 1, first: i === 0, last: i === items.length - 1 } });
			});
		}
	}
	return out;
}

export function stringify(v: unknown): string {
	if (v == null) return "";
	if (Array.isArray(v)) return v.map(stringify).filter((s) => s !== "").join(", ");
	if (typeof v === "object") return JSON.stringify(v);
	return String(v);
}

export function truthy(v: unknown): boolean {
	if (Array.isArray(v)) return v.length > 0;
	return v !== null && v !== undefined && v !== "" && v !== false && v !== 0;
}

/** Split on a separator, ignoring separators inside quotes or regex-looking args. */
export function splitOutside(s: string, seps: string[]): string[] {
	const parts: string[] = [];
	let cur = "";
	let quote: string | null = null;
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (quote) {
			cur += c;
			if (c === "\\" && i + 1 < s.length) {
				cur += s[++i];
			} else if (c === quote) quote = null;
			continue;
		}
		if (c === '"' || c === "'") {
			quote = c;
			cur += c;
			continue;
		}
		const sep = seps.find((x) => s.startsWith(x, i));
		if (sep) {
			parts.push(cur);
			cur = "";
			i += sep.length - 1;
			continue;
		}
		cur += c;
	}
	parts.push(cur);
	return parts;
}

export function evalExpr(expr: string, scope: Scope): unknown {
	const [base, ...filters] = splitOutside(expr, ["|"]);
	let value = evalAtom(base.trim(), scope);
	for (const f of filters) {
		const t = f.trim();
		if (!t) continue;
		const colon = t.indexOf(":");
		const name = (colon < 0 ? t : t.slice(0, colon)).trim();
		const args = colon < 0 ? [] : splitOutside(t.slice(colon + 1), [":", ","]).map((a) => unquote(a.trim()));
		value = applyFilter(name, value, args);
	}
	return value;
}

function unquote(s: string): string {
	if (s.length >= 2 && (s[0] === '"' || s[0] === "'") && s[s.length - 1] === s[0]) {
		return s.slice(1, -1).replace(/\\(["'\\])/g, "$1").replace(/\\n/g, "\n").replace(/\\t/g, "\t");
	}
	return s;
}

function evalAtom(atom: string, scope: Scope): unknown {
	if (!atom) return "";
	if (/^["']/.test(atom)) return unquote(atom);
	if (/^-?\d+(\.\d+)?$/.test(atom)) return Number(atom);
	if (atom === "true") return true;
	if (atom === "false") return false;
	if (atom === "null") return null;
	// path: a.b[0].c  or  a[*].b (map over arrays)
	const parts = atom.match(/[^.[\]]+|\[\*\]|\[\d+\]|\["[^"]*"\]/g) ?? [];
	let cur: unknown = scope;
	let mapped = false;
	for (const p of parts) {
		if (p === "[*]") {
			mapped = true;
			continue;
		}
		const key = p.startsWith("[") ? p.slice(1, -1).replace(/^"|"$/g, "") : p;
		if (mapped && Array.isArray(cur)) cur = cur.map((x: any) => (x == null ? undefined : x[key]));
		else if (Array.isArray(cur) && /^\d+$/.test(key)) cur = cur[Number(key)];
		else cur = cur == null ? undefined : (cur as any)[key];
	}
	return cur;
}

function evalCond(cond: string, scope: Scope): unknown {
	const ors = splitOutside(cond, [" or ", " || "]);
	if (ors.length > 1) return ors.some((c) => truthy(evalCond(c, scope)));
	const ands = splitOutside(cond, [" and ", " && "]);
	if (ands.length > 1) return ands.every((c) => truthy(evalCond(c, scope)));
	const c = cond.trim();
	if (c.startsWith("not ")) return !truthy(evalCond(c.slice(4), scope));
	if (c.startsWith("!") && !c.startsWith("!=")) return !truthy(evalCond(c.slice(1), scope));
	for (const op of [" contains ", " == ", " != ", " >= ", " <= ", " > ", " < "]) {
		const parts = splitOutside(c, [op]);
		if (parts.length === 2) {
			const a = evalExpr(parts[0].trim(), scope);
			const b = evalExpr(parts[1].trim(), scope);
			switch (op.trim()) {
				case "contains":
					return Array.isArray(a) ? a.map(String).includes(String(b)) : stringify(a).includes(stringify(b));
				case "==":
					return stringify(a) === stringify(b);
				case "!=":
					return stringify(a) !== stringify(b);
				case ">=":
					return Number(a) >= Number(b);
				case "<=":
					return Number(a) <= Number(b);
				case ">":
					return Number(a) > Number(b);
				case "<":
					return Number(a) < Number(b);
			}
		}
	}
	return evalExpr(c, scope);
}
