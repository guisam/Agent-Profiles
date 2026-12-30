import path from "node:path";
import { assess } from "./drift-triage.ts";
import { libraryInfo } from "./library.ts";
import {
	previewUpdate,
	shellArg,
	updateCommand,
	versionFiles,
} from "./outdated.ts";
import { inStoreSession } from "./package-store.ts";
import { hashTree } from "./packages.ts";
import { previewSkillPin } from "./resolve.ts";
import { type Row, skillDrift } from "./skill-drift.ts";
import { prepareReview } from "./skill-feedback.ts";
import { safe } from "./skill-preview.ts";
import { parseSpecification } from "./skill-verification.ts";

type Options = {
	root: string;
	storeRoot?: string;
	id: string;
	host: string;
	model: string;
	role?: string;
	reviewRoot?: string;
	baseline?: string;
	feedback?: unknown;
	evidence?: unknown;
};

function choice(input: Options, original: boolean) {
	const { root, storeRoot, host, model, role, id } = input;
	const selection = previewSkillPin(
		{ root, storeRoot, host, model, role, identitySource: "user" },
		id,
		original,
	);
	const { name, version, sha256, selectors } = selection.pin;
	const info = libraryInfo({ root, storeRoot, name, version });
	const entry = info.versions[0];
	if (!entry || "error" in entry || entry.sha256 !== sha256)
		throw new Error("Package does not match the locked bytes");
	const files = versionFiles(storeRoot, name, version, entry.revisionDigest);
	const sources =
		files
			.find((f) => f.path === "PROVENANCE.md")
			?.bytes.toString("utf8")
			.split(/\r?\n/)
			.filter((line) => line.startsWith("Source:")) ?? [];
	const claimedSource =
		sources.length === 1
			? (/^Source: (https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/tree\/[a-f0-9]{40}(?:\/[\w./-]+)?)$/.exec(
					sources[0],
				)?.[1] ?? null)
			: null;
	const specs = files.filter((f) =>
		["SPECIFICATION.md", "NORTH_STAR.md"].includes(f.path),
	);
	const approval = info.approvals?.find((item) => item.version === version);
	const claims = info.evidence.filter(
		(row) =>
			row.assignment.model === model &&
			row.assignment.host === host &&
			row.assignment.role === selection.role,
	);
	return {
		...selection,
		namespace: name.split("/")[0],
		publisher: null,
		claimedSource,
		bundledSpecification: original && specs.length ? hashTree(specs) : null,
		source: entry.source,
		approval: approval ?? null,
		match: original
			? "default pin"
			: selection.pin.selectedBy === "binding-default"
				? "default fallback"
				: selectors.host && selectors.model
					? "host and model assignment"
					: "broader assignment",
		tree: hashTree(
			files.filter(
				(f) =>
					!original || !["SPECIFICATION.md", "NORTH_STAR.md"].includes(f.path),
			),
		),
		evaluations: claims.map(
			({ origin, outcome, resultId, resultDigest, labels }) => ({
				origin,
				outcome,
				resultId,
				resultDigest,
				labels,
			}),
		),
		otherEvaluations: info.evidence.length - claims.length,
		problems: info.problems,
	};
}

function execution(input: Options, row: Row | undefined, current: boolean) {
	if (!input.reviewRoot || input.feedback === undefined)
		return { status: "no execution report" } as const;
	if (!row || !current)
		return { status: "unknown — missing or stale review" } as const;
	try {
		const result = prepareReview(input.reviewRoot, input.feedback, {
			evidence: input.evidence,
		});
		const { binding, observation } = result.evidence;
		const { execution, source, environment } = result.contributor.claims;
		if (
			!execution ||
			!result.requirementResults ||
			observation.client !== input.host ||
			observation.model !== input.model ||
			binding.target !== row.current?.target ||
			binding.specification !== row.current?.specification ||
			binding.canonical !== row.current?.canonical ||
			!("adaptation" in binding) ||
			binding.adaptation !== row.current?.adaptation ||
			Date.parse(execution.observedAt) > Date.now()
		)
			return { status: "unknown — mismatched report" } as const;
		const rules = new Map(
			parseSpecification(result.evidence.specification ?? "").requirements.map(
				(rule) => [rule.id, rule.description],
			),
		);
		return {
			status: "contributor observations (unverified)",
			environment,
			host: observation.client,
			model: observation.model,
			clientVersion: observation.clientVersion,
			expected: observation.expected,
			source,
			observedAt: execution.observedAt,
			results: result.requirementResults.map((item) => {
				const run = execution.results.find((r) => r.id === item.id);
				return {
					...item,
					description: rules.get(item.id),
					observation: run?.observation,
					test: run?.test,
				};
			}),
		};
	} catch {
		return { status: "unknown — invalid or stale evidence" } as const;
	}
}

type Choice = ReturnType<typeof choice>;

function actions(
	input: Options,
	original: Choice,
	configured: Choice,
	distinct: boolean,
	hold: boolean,
) {
	const root = path.resolve(input.root),
		storeRoot = input.storeRoot ? path.resolve(input.storeRoot) : undefined;
	const assignment = {
		model: input.model,
		host: input.host,
		role: configured.role,
	};
	const scope = [
		"--role",
		assignment.role,
		"--model",
		assignment.model,
		"--host",
		assignment.host,
		"--root",
		root,
		...(storeRoot ? ["--store", storeRoot] : []),
	]
		.map(shellArg)
		.join(" ");
	const verify = `npx --no agent-profiles library compare ${shellArg(input.id)} ${scope}`;
	const activate = `npx --no agent-profiles resolve --skill ${shellArg(input.id)} --identity-source user ${scope}`;
	const base = {
		reason: undefined,
		switchDefault: undefined,
		verify,
		activate: !hold && !configured.blocked ? activate : null,
	};
	if (hold)
		return {
			...base,
			reason:
				"Advisory hold. Resolve the concern before switching or invoking.",
		};
	if (!distinct)
		return { ...base, reason: "Already using the project default." };
	if (original.blocked)
		return { ...base, reason: "Default blocked. No switch offered." };
	const cross = original.pin.name !== configured.pin.name;
	const target = (pin: Choice["pin"]) =>
		`pin:${cross ? `${pin.name}@` : ""}${pin.version}`;
	const update = {
		root,
		storeRoot,
		binding: configured.pin.binding,
		version: target(original.pin),
		assignment,
	};
	try {
		const plan = previewUpdate(update);
		if (
			plan.status !== "preview" ||
			plan.trustBlockers.length ||
			plan.before.package !== configured.pin.name ||
			plan.before.version !== configured.pin.version ||
			plan.after.package !== original.pin.name ||
			plan.after.version !== original.pin.version
		)
			return {
				...base,
				reason:
					"Update unavailable or blocked. Recheck the selection and policy.",
			};
		const undo =
			plan.rule.action === "add" ? "inherit" : target(configured.pin);
		return {
			...base,
			switchDefault: {
				scope:
					plan.rule.action === "add"
						? "inherited selection; creates a new exact override"
						: "existing exact override; replaces this binding",
				preview: updateCommand(update, root),
				apply: plan.applyCommand,
				activate,
				rollbackPreview: updateCommand({ ...update, version: undo }, root),
				rollbackTarget: undo,
				previousBlocked: !!configured.blocked,
			},
		};
	} catch (error) {
		return {
			...base,
			reason: `Update unavailable: ${error instanceof Error ? error.message : "preview failed"}`,
		};
	}
}

export const comparePins = inStoreSession((input: Options) => {
	const original = choice(input, true);
	const configured = choice(input, false);
	const distinct =
		original.pin.name !== configured.pin.name ||
		original.pin.version !== configured.pin.version;
	// A manifest name or model label alone cannot bind a review to these packages.
	const matches =
		input.reviewRoot && distinct
			? skillDrift(input.reviewRoot, input.baseline, undefined, true).filter(
					(row) =>
						row.client === input.host &&
						row.model === input.model &&
						(row.current?.canonical === original.tree ||
							row.reviewed?.canonical === original.tree) &&
						(row.current?.adaptation === configured.tree ||
							row.reviewed?.adaptation === configured.tree),
				)
			: [];
	const row = matches.length === 1 ? matches[0] : undefined;
	const current =
		!!row?.current?.specification &&
		!!row.reviewed &&
		!row.reasons.length &&
		(!original.bundledSpecification ||
			original.bundledSpecification === row.current.specification) &&
		row.current.canonical === original.tree &&
		row.current.adaptation === configured.tree;
	const review = row && !current ? assess(row) : undefined;
	if (
		review &&
		original.bundledSpecification &&
		original.bundledSpecification !== row?.current?.specification
	) {
		review.level = "hold";
		review.holds.push(
			"The installed original contains a different specification",
		);
	}
	return {
		preview: true,
		id: input.id,
		host: input.host,
		model: input.model,
		role: configured.role,
		original,
		configured,
		distinct,
		structural: current
			? "matches reviewed files"
			: row
				? "drifted"
				: matches.length > 1
					? "ambiguous mapping"
					: "unknown",
		reviewedSpecification: row?.reviewed?.specification ?? null,
		checkedAt: new Date().toISOString(),
		rationale: row?.rationale,
		previousRationale: row?.previousRationale,
		review: review ?? null,
		behavior: execution(input, row, current),
		actions: actions(
			input,
			original,
			configured,
			distinct,
			review?.level === "hold",
		),
	};
});

export function formatPins(r: ReturnType<typeof comparePins>) {
	const lines = [
		`Read-only comparison for ${r.id} — ${r.host} / ${r.model} / ${r.role}`,
	];
	for (const [label, c] of [
		["Project default (original candidate)", r.original],
		["Configured", r.configured],
	] as const) {
		lines.push(
			`${label}: ${c.pin.name}@${c.pin.version} — ${c.match} (${c.pin.selectedBy})`,
			`  Publisher unknown; namespace ${c.namespace}, source ${c.source}. Approval: ${c.approval?.status ?? "unknown"}`,
			c.blocked
				? `  Enforced block for signed invocation: ${c.blocked}. No automatic fallback.`
				: c.routes.some((route) => route.route === "confirm")
					? "  Confirmation required"
					: "  Signed invocation checks passed",
		);
		if (c.claimedSource)
			lines.push(`  Claimed upstream (unverified): ${c.claimedSource}`);
		for (const signature of c.approval?.approvedBy ?? [])
			lines.push(
				`  Approved by ${signature.principal} on ${signature.approvedAt}`,
			);
		for (const reason of [
			...(c.approval?.policy ?? []),
			...(c.approval?.problems ?? []),
		])
			lines.push(`  Trust: ${reason}`);
		for (const route of c.routes)
			lines.push(
				`  ${route.owner} → ${route.dependency}@${route.version ?? "native"} (${route.policy}, ${route.route})`,
			);
		lines.push(
			`  Matching retained evaluations: ${c.evaluations.length}; other contexts excluded: ${c.otherEvaluations}`,
		);
		for (const e of c.evaluations)
			lines.push(
				`  ${e.resultId}: ${e.origin}, ${e.outcome} (external claim, runtime unverified)`,
			);
		for (const problem of c.problems) lines.push(`  Unknown: ${problem}`);
	}
	if (r.distinct && r.structural === "unknown")
		lines.push(
			"No exact original/implementation review mapping. Check --review-root and the requested model.",
		);
	if (!r.distinct)
		lines.push("Same package selected. No separate implementation to compare.");
	lines.push(
		`Structural check ${r.checkedAt}: ${r.structural}. Reviewed specification: ${r.reviewedSpecification ?? "unknown"}`,
	);
	if (r.previousRationale)
		lines.push(
			`Previously reviewed: ${r.previousRationale.why} Preserve: ${r.previousRationale.preserve} Reference: ${r.previousRationale.evidence ?? "unknown"}`,
		);
	if (r.rationale)
		lines.push(
			`Difference: ${r.rationale.why} Preserve: ${r.rationale.preserve} Reference: ${r.rationale.evidence ?? "unknown"}`,
		);
	if (r.review)
		lines.push(
			`Advisory [${r.review.level}] — pending review, not enforced by the resolver: ${[...r.review.reasons, ...r.review.holds, ...r.review.unknown].join(", ")}`,
		);
	lines.push(
		`Implementation behavior: ${r.behavior.status}. Last observation: ${r.behavior.observedAt ?? "unknown"}. Source: ${r.behavior.source ?? "unknown"}`,
	);
	if (r.behavior.results) {
		lines.push(
			`Reported for ${r.configured.pin.name}@${r.configured.pin.version}, ${r.behavior.host} / ${r.behavior.model}. Client version: ${r.behavior.clientVersion ?? "unknown"}. Role not verified.`,
			`Reported environment: ${r.behavior.environment}. Expected (feedback): ${r.behavior.expected}`,
			"This supplied report is separate from retained evaluations. Check its date and environment before relying on it.",
		);
		for (const item of r.behavior.results)
			lines.push(
				`  ${item.id} [${item.outcome}] ${item.description} Observed: ${item.observation ?? "not reported"}${item.test ? ` (test: ${item.test})` : ""}`,
			);
	}
	const { verify, activate, switchDefault: move, reason } = r.actions;
	lines.push(
		"No pins changed. Verify the selected pin and signed checks:",
		verify,
	);
	if (activate)
		lines.push(
			"After review, print the configured instructions for a single request (does not change a live session):",
			activate,
		);
	if (reason) lines.push(reason);
	if (move) {
		lines.push(
			`Optional switch to ${r.original.pin.name}@${r.original.pin.version} for this role, host and model (${move.scope}). Preview first:`,
			move.preview,
			"Only if the preview is acceptable, apply the reviewed change:",
			move.apply,
			"Repeat the verification command above. Confirm the default version and signed checks before printing instructions:",
			move.activate,
			`Undo preview (save before switching): ${move.rollbackTarget === "inherit" ? "remove the new override" : "restore the previous exact override"}.`,
			move.rollbackPreview,
			move.previousBlocked
				? "Previous choice was blocked. Do not restore it until trust is resolved."
				: "Check the previous version and approvals. Use the fresh apply command from the undo preview, then verify again.",
		);
	}
	if (activate || move)
		lines.push(
			"Use these commands on the project machine. For an AP-connected client, start a fresh session with the same host, model and role and invoke the registered skill. For manual use, review the printed context for private data before including it with your request.",
		);
	return lines.map(safe).join("\n");
}
