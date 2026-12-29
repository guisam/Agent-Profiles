const prompts = {
	"required output": "Does every case need this format, even a simple one?",
	"additional step":
		"When is this extra work necessary? Ask for an example that benefits.",
	"stopping condition":
		"Could this end the task with an earlier obligation unresolved?",
	"mandatory instruction": "Does this restriction remove useful discretion?",
};

function classify(text: string): keyof typeof prompts | undefined {
	if (/^(?:stop|finish|end) (?:once|when|as soon as)\b/i.test(text))
		return "stopping condition";
	if (/\b(?:not always|not required to|do not have to)\b/i.test(text)) return;
	if (/\bmust (?:not|never)\b/i.test(text)) return "mandatory instruction";
	const mandatory = /\b(?:always|must|every time|required to)\b/i.test(text);
	if (
		mandatory &&
		/\b(?:end with|summary|recap|format|output|return|respond|include)\b/i.test(
			text,
		)
	)
		return "required output";
	if (
		/\b(?:first|always|must|required to) (?:ask|request|run|collect|gather|execute|perform)\b/i.test(
			text,
		)
	)
		return "additional step";
	if (mandatory) return "mandatory instruction";
}

// Compare prose lines regardless of their section or list position.
function* prose(source: string) {
	const lines = source.replace(/^\uFEFF/, "").split(/\r?\n/);
	let fence = "",
		front =
			lines[0]?.trim() === "---" &&
			lines.slice(1).some((l) => l.trim() === "---");
	for (const [index, raw] of lines.entries()) {
		const s = raw.trim();
		if (front) {
			if (index && s === "---") front = false;
			continue;
		}
		if (fence) {
			if (s.startsWith(fence) && /^~+$|^\x60+$/.test(s)) fence = "";
			continue;
		}
		const marker = /^(~{3,}|\x60{3,})/.exec(s);
		if (marker) {
			fence = marker[1];
			continue;
		}
		if (!s || /^[>#]/.test(s)) continue;
		const text = s
			.replace(/^(?:[-+*]|\d+[.)])\s+/, "")
			.replaceAll("**", "")
			.replace(/\s+/g, " ");
		yield { line: index + 1, text };
	}
}

type Signal = { line: number; kind: keyof typeof prompts; question: string };
export function behavioralScope(
	original: string | undefined,
	candidate: string,
) {
	const signals: Signal[] = [];
	if (original === undefined)
		return {
			status: "unknown",
			signals,
			note: "No original supplied. Pass --original to compare instructions.",
		};
	const inherited = new Set(Array.from(prose(original), (item) => item.text));
	let total = 0;
	for (const { text, line } of prose(candidate)) {
		if (inherited.has(text)) continue;
		const kind = classify(text);
		if (!kind) continue;
		total++;
		if (signals.length < 12)
			signals.push({ line, kind, question: prompts[kind] });
	}
	return {
		status: "advisory",
		signals,
		note: total
			? `Showing ${signals.length} of ${total} wording signals. Check each against the original and specification.`
			: "No matching wording changes. Behavioral equivalence remains unverified.",
	};
}
