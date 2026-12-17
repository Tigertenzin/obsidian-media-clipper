// Usage: node cdp.mjs eval "<js>"   |   node cdp.mjs shot out.png [width height mobile]
const [cmd, arg, w, h, mobile] = process.argv.slice(2);
const list = await (await fetch("http://127.0.0.1:9333/json/list")).json();
const page = list.find((t) => t.type === "page");
const ws = new WebSocket(page.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 0;
const send = (method, params = {}) =>
	new Promise((res, rej) => {
		const my = ++id;
		const on = (ev) => {
			const m = JSON.parse(ev.data);
			if (m.id === my) { ws.removeEventListener("message", on); m.error ? rej(new Error(JSON.stringify(m.error))) : res(m.result); }
		};
		ws.addEventListener("message", on);
		ws.send(JSON.stringify({ id: my, method, params }));
	});
if (cmd === "eval") {
	const r = await send("Runtime.evaluate", { expression: arg, awaitPromise: true, returnByValue: true });
	console.log(r.exceptionDetails ? "ERROR: " + (r.exceptionDetails.exception?.description ?? JSON.stringify(r.exceptionDetails)) : JSON.stringify(r.result.value, null, 1));
} else if (cmd === "viewport") {
	if (arg === "off") await send("Emulation.clearDeviceMetricsOverride");
	else await send("Emulation.setDeviceMetricsOverride", { width: Number(arg), height: Number(w), deviceScaleFactor: 2, mobile: true });
	console.log("ok");
} else if (cmd === "shot") {
	const r = await send("Page.captureScreenshot", { format: "png" });
	(await import("node:fs")).writeFileSync(arg, Buffer.from(r.data, "base64"));
	console.log("saved", arg);
}
ws.close();
