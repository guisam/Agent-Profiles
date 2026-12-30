import type { resolveInstructions } from "./resolve.ts";
export function invocationBodies(
	result: ReturnType<typeof resolveInstructions>,
	id: string,
) {
	if (result.installRequired || result.workflow)
		throw new Error("Expected locked skill packages");
	// The resolver also loads role requirements. Only return the explicitly
	// activated dependency graph, in dependency-first order.
	const ids = new Set<string>();
	for (const link of result.skillLinks ?? [])
		if (link.route !== "native") ids.add(link.dependency);
	ids.add(id);
	const entries = [];
	for (const skill of ids) {
		const entry = result.loaded.find(
			(item) =>
				item.id === skill &&
				(item.kind === "requested-skill" || item.kind === "required-skill"),
		);
		if (!entry?.package || !entry.content.trim())
			throw new Error("Missing approved skill");
		entries.push({
			id: skill,
			name: entry.package.name,
			version: entry.package.version,
			sha256: entry.package.sha256,
			content: entry.content,
		});
	}
	return entries;
}
