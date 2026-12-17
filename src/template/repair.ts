/**
 * Keeps template frontmatter valid YAML.
 *
 * `cover: {{cover}}` isn't valid YAML ({…} is a map), so when a template is edited in
 * Obsidian's Properties view it gets rewritten as
 *     cover:
 *       "{ cover }":
 * This turns that back into a variable, and quotes any unquoted {{…}} / {%…%} values so
 * it can't happen again. Body text is never changed.
 */
import { splitFrontmatter } from "./note";

/** YAML-quote a template value: double quotes unless it contains them, then single quotes. */
function q(v: string): string {
	if (!v.includes('"')) return `"${v}"`;
	return `'${v.replace(/'/g, "''")}'`;
}

export function repairTemplate(text: string): { text: string; repaired: boolean } {
	const { fm } = splitFrontmatter(text);
	if (fm === null) return { text, repaired: false };
	let out = fm;
	// 1. Obsidian's rewrite: `key:` + `  "{ expr }":` (sometimes followed by "null").
	out = out.replace(/^([^\s#][^:\n]*):[ \t]*\n[ \t]+["']\{ ?(.+?) ?\}["']:[ \t]*(?:null)?[ \t]*$/gm, (_m, key, expr) => `${key}: ${q(`{{${expr.trim()}}}`)}`);
	// 2. Unquoted scalar values starting with {{ or {%.
	out = out.replace(/^([^\s#][^:\n]*):[ \t]+(\{[{%].*?)[ \t]*$/gm, (_m, key, val) => `${key}: ${q(val)}`);
	// 3. Unquoted {{…}} / {%…%} items inside flow lists: [review, {% if … %}…{% endif %}]
	out = out.replace(/^([^\s#][^:\n]*):[ \t]+\[(.*)\][ \t]*$/gm, (m, key, inner: string) => {
		const items = splitFlowItems(inner);
		if (!items.some((i) => /^\{[{%]/.test(i))) return m;
		return `${key}: [${items.map((i) => (/^\{[{%]/.test(i) ? q(i) : i)).join(", ")}]`;
	});
	// 4. Block list items: `  - {{genres}}`
	out = out.replace(/^([ \t]+-[ \t]+)(\{[{%].*?)[ \t]*$/gm, (_m, lead, val) => `${lead}${q(val)}`);
	if (out === fm) return { text, repaired: false };
	return { text: text.replace(fm, out), repaired: true };
}

/** Split a flow list's inside on commas outside quotes, {{ }} and {% %}. */
function splitFlowItems(s: string): string[] {
	const out: string[] = [];
	let cur = "";
	let depth = 0;
	let quote: string | null = null;
	for (let i = 0; i < s.length; i++) {
		const c = s[i];
		if (quote) {
			cur += c;
			if (c === quote) quote = null;
		} else if ((c === '"' || c === "'") && depth === 0 && !cur.trim()) {
			quote = c;
			cur += c;
		} else if (s.startsWith("{{", i) || s.startsWith("{%", i)) {
			depth++;
			cur += s.slice(i, i + 2);
			i++;
		} else if (s.startsWith("}}", i) || s.startsWith("%}", i)) {
			depth--;
			cur += s.slice(i, i + 2);
			i++;
		} else if (c === "," && depth === 0) {
			out.push(cur.trim());
			cur = "";
		} else cur += c;
	}
	if (cur.trim()) out.push(cur.trim());
	return out;
}
