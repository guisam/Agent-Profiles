import { lstatSync } from "node:fs";
import { errorCode, readBounded, safePath } from "./files.ts";

function nonempty(value: unknown): value is string {
	return typeof value === "string" && value.trim().length > 0;
}

function prompts(value: unknown, behavioral = false) {
	if (!Array.isArray(value)) return false;
	return value.every(
		(row) =>
			nonempty(row?.prompt) &&
			(!behavioral ||
				(Array.isArray(row.expectations) &&
					row.expectations.length > 0 &&
					row.expectations.every(nonempty))),
	);
}

// This convention identifies a suite by name only, never by the skill's tree digest.
export function discoverEvaluation(
	root: string,
	name: string,
	unique: boolean,
	budget: { bytes: number },
) {
	if (!unique) return { status: "ambiguous" } as const;
	if (!/^[a-z0-9][a-z0-9_-]{0,127}$/.test(name))
		return { status: "unsupported name" } as const;
	const source = `evals/cases/${name}.json`;
	let bytes: Buffer;
	try {
		const stat = lstatSync(safePath(root, source));
		if (!stat.isFile() || stat.size > 65536)
			return { status: "unreadable", source } as const;
		if (stat.size > budget.bytes)
			return { status: "limit reached", source } as const;
		bytes = readBounded(root, source);
		budget.bytes -= bytes.length;
	} catch (error) {
		return errorCode(error) === "ENOENT"
			? ({ status: "not found" } as const)
			: ({ status: "unreadable", source } as const);
	}
	const invalid = { status: "invalid", source } as const;
	try {
		const suite = JSON.parse(
			new TextDecoder("utf-8", { fatal: true }).decode(bytes),
		);
		if (suite?.skill_name !== name) return invalid;
		const { evals = [], trigger = {} } = suite;
		const { positive = [], negative = [] } = trigger;
		if (
			!prompts(evals, true) ||
			!prompts(positive) ||
			!prompts(negative) ||
			typeof trigger !== "object" ||
			Array.isArray(trigger) ||
			!(evals.length + positive.length + negative.length)
		)
			return invalid;
		return {
			status: "available",
			source,
			behavioralCases: evals.length as number,
			positiveTriggers: positive.length as number,
			negativeTriggers: negative.length as number,
			results: "not assessed",
		} as const;
	} catch {
		return invalid;
	}
}
