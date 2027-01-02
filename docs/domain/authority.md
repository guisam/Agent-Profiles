# Authority and approval

A moderator in drift triage is a suggested reviewer. AP suggests one when the affected variants share a route. Other groups go to the maintainer. Routing confers no signing or merge authority. Repository permissions and project trust policy are separate controls.

When a moderator accepts an adaptation, that is a recommendation to the maintainer only. The maintainer makes the final decision. Record it as “moderator recommended” until the maintainer decides. The recommendation grants no package approval, merge permission or permission to activate the skill.

A package approval is an SSH signature binding the package and version, content digest, revision digest when present, principal and time. Approval is opt-in. Check effective policy before saying a signature is required. Either machine or project policy can require approval. Only the machine selects the signer file. Project restrictions can narrow the allowed principals. A review recommendation, a signed approval and evidence of good behavior answer different questions. Older guardrail notes predate signed approvals.

Sources: src/drift-triage.ts (triageDrift), src/approvals.ts (ApprovalPayload), docs/trust.md, docs/wiki/Maintain-init.md (drift triage).
