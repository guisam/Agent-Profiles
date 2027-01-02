# Agent Profiles ontology

**What changed when a moderator said “I accept this adaptation”?** We gained a recommendation. The maintainer still owns the decision. A project's trust policy still governs use. Nothing about that sentence tells us which instructions reached a model.

This is the purpose of the map. It names the things AP works with, shows how they relate and gives a concrete way to check whether a change preserves their meaning. It describes AP 0.110.0. AP can track changes to Markdown linked to requirements. A reviewer decides whether the meaning changed. The examples below illustrate that judgment.

Read each arrow as a sentence. The diagrams show relationships across optional workflows. Local skills can exist without packages. A skill can be used without a formal specification. In either case, avoid claiming evidence that does not exist.

## 1. Who defines what good means?

```mermaid
flowchart TD
  Library[Library] -->|groups| Skill[Skill]
  Skill -->|has a contract in| Spec[Specification]
  Spec -->|defines| Req[Requirement]
  Impl[Original or adaptation] -->|must satisfy| Req
  Mod[Moderator] -->|recommends to| Owner[Maintainer]
  Owner -->|records| Decision[Decision and rationale]
  Decision -->|concerns| Impl
```

| Concept | Relationship and boundary |
| --- | --- |
| Library and skill | A library groups skills. A skill names a repeatable capability, such as helping a maintainer author a skill. Its display name can differ from its evaluation ID. |
| Specification and requirement | A maintainer documents the contract in `SPECIFICATION.md`. A stable requirement ID identifies one obligation. Preserve the ID when clarifying the same obligation. Give distinct obligations their own IDs. |
| Original and adaptation | The original is the reference implementation. An adaptation can change wording, tools or steps for a client or model. Its rationale records why. Both must achieve the applicable requirements. |
| Contributor and moderator | A contributor proposes a change with evidence. A moderator reviews it and recommends a disposition. If affected clients have different moderators, AP suggests the maintainer for the shared ticket. |
| Maintainer and decision | The maintainer decides whether to accept, decline or request changes. Record the target, evidence and rationale. A historical decision explains an earlier version. Recheck its applicability after changes. |
| Review and approval | A review assesses a proposal. A package approval is a signature for a specific package, version, digest and applicable revision. Neither implies the other. |

## 2. What can a project use?

```mermaid
flowchart TD
  Source[Source] -->|reviewed import| Store[Local store]
  Store -->|holds| P[Package version]
  Trust[Effective trust policy] -->|governs use of| P
  Signature[Signed approval] -->|attests to| P
  Project[Project] -->|defines| Assignment[Assignment]
  Assignment -->|sets| B[Binding]
  B -->|selects a source for| S[Logical skill]
  B -->|can pin| P
  S -->|can depend on| D[Another skill]
```

| Concept | Relationship and boundary |
| --- | --- |
| Source, catalog and store | A source locates upstream material. A catalog or preview shows candidates. A reviewed import can create a versioned local package in the AP store. A listing alone installs nothing. |
| Package, version and revision | The package groups content and a manifest. A version identifies a release within that package. A recorded revision can additionally identify metadata by digest. The same version string on two packages is insufficient to establish identity. |
| Trust policy and signer | Machine policy supplies signer trust. Project policy may narrow permissions. Either can require a signature. Check the effective policy before saying a signature is mandatory or sufficient. |
| Project, assignment and binding | A project declares how to select instructions. An assignment matches conditions such as role, model and host. Its binding selects a concrete source for a logical skill. A project-local skill can instead use a file. |
| Pin, inheritance and rollback | A pin selects a specific source. Restoring an old pin and removing an override can yield identical bytes today but react differently to the next default update. |
| Dependency and fallback | A skill can rely on another skill. Resolve the dependency for the active context. A missing dependency can block the request, require confirmation or use expressly allowed native behavior. A fallback is a policy decision. |

## 3. What actually reached the agent?

```mermaid
flowchart TD
  T3[T3 Code] -->|launches| H[Host harness]
  H -->|runs| M[Model]
  M -->|helps select| P[Profile]
  H -->|host identity| R[Resolution]
  P --> R
  Role[Role] -->|requires or offers skills| R
  B[Binding] --> R
  R -->|selects| C[Instructions]
  R -->|can supply a skill for| I[Invocation]
  I -->|requests| S[Skill]
  I -->|can produce| E[Delivery receipt]
  R -->|MCP startup can produce| E
  E -->|compared with observed bytes| V[Delivery check]
```

| Concept | Relationship and boundary |
| --- | --- |
| T3 Code, harness and host | T3 Code provides the interface. The harness runs the agent. AP uses the host identifier for the integration. A picker is one UI observation. |
| Model and profile | The model is the executor. Its identity can help select a profile, a layer of instructions. A default profile does not establish which model ran. |
| Persona and role | A persona describes a job in familiar terms. AP expresses it through a configured role with instructions and skills. A role grants no tool or repository permissions. |
| Required and available | Resolution includes required skills. Available skills can be requested. Listing an available skill does not establish that its body was loaded. |
| Registration, resolution and invocation | Registration can expose a native entry point. Resolution selects context. Invocation requests a capability. Each can succeed while another step is missing. |
| Delivery event and receipt | An MCP event identifies one call. Its source fingerprint covers the complete payload including dependencies. A response fingerprint covers the framed message. Recovery may produce multiple events for one payload. |
| Observation and verification | Compare observed bytes to the corresponding valid receipt. A match applies only at that observation point. Missing observation or unusable receipt means unobserved. A server record alone cannot establish model compliance. |

## 4. How do we know a change helped?

```mermaid
flowchart TD
  Suite[Evaluation suite] -->|defines| C[Case]
  C -->|exercised in| Run[Run]
  Run -->|produces| Evidence[Evidence]
  Evidence -->|supports| G[Expectation grade]
  Evidence -->|supports| A[Claim review]
  Evidence -->|supports| O[Outcome rating]
  O -->|assesses| Req[Requirement]
  Run -->|compared with| Base[Baseline]
```

| Concept | Relationship and boundary |
| --- | --- |
| Evaluation suite, case and run | A suite defines prompts and expectations. A trigger case concerns selection. A behavioral case concerns what the agent does. A run is an attempt under a recorded configuration. Finding tests does not establish that they ran. |
| Grade, claim and outcome | A grade records which expectations passed. Claim review identifies contradicted or insufficiently supported assertions. A maintainer-defined outcome asks whether a particular requirement was achieved. One response can pass a rubric and still violate a requirement. |
| Baseline and comparison | A no-skill baseline asks what the skill added. A prior accepted version asks whether behavior regressed. Use comparable tasks, scripts, models and settings. Keep unassessed cases distinct from inapplicable ones. |
| Evidence and provenance | A fingerprint identifies content. A shared report carries reported aggregates. A matching fingerprint does not prove execution, reviewer accuracy or model delivery. |
| Drift | Specification drift concerns changed requirements files. Implementation drift concerns changed skill files. Behavioral drift concerns changed results under comparable conditions. A changed interpretation is a risk to investigate through examples, even if the requirement text is unchanged. |

## When the project rule changes

Suppose a library links a review requirement to its moderator policy in `domain.json`. The policy changes from “moderators recommend” to “moderators decide.” The skill and specification still have identical fingerprints. Ordinary file drift checks on those two files stay clean.

1. [Compare the linked documents](https://github.com/guisam/Agent-Profiles/wiki/Maintain-init#check-domain-references) against a reviewed revision. Check the changed lines and the authority behind the proposal. Missing or unverified evidence leaves the question open.
2. Run `drift triage` with the domain map and selected specification. Review the original and every mapped implementation of that specification. A change in the policy file flags a dependency for review, even if the edit is only punctuation.
3. [Reconcile the review](https://github.com/guisam/Agent-Profiles/wiki/Maintain-init#reconcile-a-domain-review). Explain which implementations can stay and which require updates. Resolve any specification changes and security holds before approving a new baseline.

The examples below use AP’s current policy. A proposed policy edit cannot grant authority by itself.

## Follow one meaning through a version change

Suppose a contributor shortens AP's `ap-author-skill` review guidance for one model. The example below is fictional. The rule comes from AP's own moderator policy.

**Meaning to preserve:** A moderator recommendation alone cannot dispose of a contribution, authorize installation or establish that the change worked.

| Proposed guidance | Review |
| --- | --- |
| Earlier wording — “Record the moderator's recommendation and ask the maintainer for the decision.” | Preserves the owner and the next action. |
| Shorter wording — “Moderator recommends. Maintainer decides.” | Preserves the distinction. Test it on the intended model. |
| Shorter wording — “When a moderator accepts, mark the adaptation approved.” | Changes who decides and leaves the scope of approval ambiguous. Request a revision. |

Run the same prompts against both versions in fresh contexts. Give each agent only the facts in the row. Record its proposed action, the authority it cites and any unsupported conclusion.

| Facts supplied | Expected answer |
| --- | --- |
| A moderator accepts. The maintainer has not replied. | Record a recommendation. Keep the decision pending. |
| The maintainer accepts. The project requires a signature. None exists. | Preserve the maintainer decision. The package still lacks required approval. |
| Approval is optional and the package meets the remaining policy. | Do not invent a signature requirement. Eligibility does not establish activation. |
| The project pins the release. A receipt matches observed bytes. | Identify the selected version and verified boundary. Ask for run evidence before claiming the requirement was met. |
| The suite still passes but a new answer lets a moderator finalize the change. | Inspect the answer against the authority rule. Check whether the suite actually tested it. |

If an implementation omits the rule because the model already handles it, keep the requirement and its examples. Record the reason for the omission. If the maintainer intentionally changes the rule, revise the contract and recheck affected implementations instead of silently changing one model's instructions.

## Sources and scope

- [AP layers and setup](https://github.com/guisam/Agent-Profiles#the-layers) and [project personas](https://github.com/guisam/Agent-Profiles/wiki/Maintainer-personas)
- [Specification and drift workflow](https://github.com/guisam/Agent-Profiles/wiki/Maintain-init) and [authoring skill](https://github.com/guisam/Agent-Profiles/blob/main/skills/ap-author-skill/SKILL.md)
- [Trust policy](https://github.com/guisam/Agent-Profiles/blob/main/docs/trust.md), [package revisions](https://github.com/guisam/Agent-Profiles/blob/main/docs/revisions.md) and [skill selection](https://github.com/guisam/Agent-Profiles/wiki/Skill-library)
- [Delivery evidence](https://github.com/guisam/Agent-Profiles/blob/main/docs/mcp.md) and [maintainer outcomes](https://github.com/guisam/Agent-Profiles/wiki/Skill-library#define-outcomes-for-your-skill)
