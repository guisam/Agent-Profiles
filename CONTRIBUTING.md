# Contributing

## Propose a feature

Open a [feature proposal](https://github.com/guisam/Agent-Profiles/issues/new?template=feature.yml) on GitHub. Start with a real task, write a short future announcement
and describe how to measure the improvement. See [Working Backwards](docs/wiki/Working-backwards.md)
and the [product scorecard](docs/wiki/Product-scorecard.md). Bug reports and
routine maintenance can use a blank issue.

## Development

Use Node.js 24 or newer and npm. From a checkout:

```sh
npm ci
npm run typecheck
npm run lint
npm run check
npm test
npm run test:package
```

Sources, the CLI and scripts are TypeScript; Node 24 runs them directly, so
development and tests need no build step. The visualizer's browser script,
`src/visualizer/app.js`, stays JavaScript (the server sends it as-is) and is
typed with JSDoc. `typecheck` runs `tsc` with full `strict` over every file,
including unused bindings, unreachable code, unused labels, and switch
fallthrough. Import local modules with their `.ts` extension. Data from parsed
records whose shape is validated at runtime uses the `Untyped` alias from
`src/packages.ts`, not scattered `any`. `lint` runs [Biome](https://biomejs.dev)'s
recommended rules over sources and tests; `check` also formats and sorts
imports in place. CI runs `biome ci`, which fails on lint errors or unformatted
files. TypeScript, Biome, and Node type declarations are development-only
dependencies. Runtime needs only `yaml` for parsing, validation, and
comment-preserving edits.

Node will not strip types inside `node_modules`, so the published package ships
`dist/`: `npm run build` (also run by `prepack`) emits it with `tsc`.

`npm run test:affected` runs only the test files your uncommitted changes can
reach (`-- <base>` or `-- a..b` for commits, `--list` to preview). It follows
imports, treats tests that spawn the CLI as importing everything the CLI does,
and falls back to the full suite for any change it cannot map. CI still runs
`npm test`.

`test:package` builds `dist/`, packs the actual npm artifact, checks its contents, installs it in
an isolated temporary project, invokes the npm executable, and exercises the
installer, wizard, resolver, doctor, and uninstall. It may need registry access
for `yaml`; it never publishes. Temporary repositories are removed afterward.
The CI matrix runs these checks on Windows, macOS, and Linux with Node 24.
On macOS, tests and package validation run concurrently in separate working
directories on one runner. The `check (macos-26, 24)` log shows package output
after the test output and reports both exit codes. Both must be zero.

CI runs automatically on pull requests, pushes to `main` and all tag pushes.
To check a branch before opening a PR, go to **Actions → CI → Run workflow**,
select the branch and choose **Run workflow**. You can also run
`gh workflow run ci.yml --ref <branch>` with the branch name substituted.

## Fast PR feedback

On pull requests, **Fast / Linux** and **Fast / Windows** report separately
while the seven full verification jobs run in parallel. Linux runs typecheck,
Biome and four cases covering the package file list, local data exclusion,
managed instruction updates and skill identity. Windows checks executable
discovery and the installed bootstrap. The focused test summaries report
case counts, test duration and UTC finish time. Use the job timings to include
setup and static checks.

Run `npm run test:fast` locally for all six cases, or append `-- core` or
`-- launcher` for one group. The quoted Windows launcher check needs Windows.
If you rename or move a selected test, update `scripts/fast-feedback.ts` too.
A missing, skipped or failing case fails its fast job without cancelling the others.
An early pass does not replace the full CI result.

## Focused verification

Start with the closest existing check. Before adding a case, ask which plausible
defect would pass the current checks and which assertion would catch it.

1. **RED.** Reproduce the bug or the smallest missing behavior. An existing
   failing case counts. Confirm the failure comes from the intended assertion.
   If you cannot reproduce it, report the gap. For a behavior-preserving
   refactor, start from a passing baseline. For prose, check examples and links.
2. **GREEN.** Make the smallest fix and rerun the same check. For a refusal,
   check the reason and any promised absence of writes. Include a valid control
   when rejecting every input would otherwise pass.
3. **Broaden verification.** Run `npm run test:affected` for local feedback.
   Use `npm test` for uncertain impact and `npm run test:package` for installation
   or distribution changes. Keep all CI checks. Report what failed, what passed
   and what remains unverified.

Stop when each distinct risk has a check. Combine equivalent parser inputs
without repeating process startup. Preserve separate checks for trust, path
containment, rollback, integrity, concurrency and user data when they can fail
independently. Keep the integration coverage described below.

For a costly new case, include one sentence in the change summary naming the
failure, why a cheaper check misses it and its measured time or added launches.
For example, one quoted Windows launch catches a shim lookup error that direct
Node execution bypasses (#131). For a missing package identity (#90), strengthen
the output assertion because even the broken command exits successfully.

During the [five-change pilot](https://github.com/guisam/Agent-Profiles/issues/132#issuecomment-7823807186),
record time to the first relevant local result, extra launches or fixture builds,
and defects caught only by wider checks in the PR summary.

## Where things live

- `src/resolve.ts`: YAML validation and deterministic instruction composition.
- `src/diagnostics.ts`: exact resolved-text accounting, streaming available-skill
  measurement, and proof/JSON presentation with explicit host boundaries.
- `src/inspect.ts`: read-only setup inventory; keep repository metadata bounded,
  machine facts separate, and skill scanning in the existing discovery adapters.
- `src/visualize.ts`, `src/visualizer/`: loopback-only HTTP adapter and static
  browser UI consuming resolver diagnostics; no build step or UI dependencies.
- `src/integrations.ts`: agent instruction targets and managed bootstrap text.
- `src/install.ts`, `src/files.ts`: installer lifecycle and guarded file writes.
- `src/configure.ts`, `src/skills.ts`, `src/wizard.ts`: validated role edits, local
  skill discovery, and terminal prompts.
- `src/presets.ts`, `src/preset-wizard.ts`: local preset inspection, import/export
  plans, and prompts reusing the existing selector and role wizard.
- `bin/agent-profiles.ts`: public CLI, including the agent-facing `resolve` command.
- `.agent-profiles/` contains AP's own development roles and skills.
- `starter/.agent-profiles/` contains the minimal starter for new projects. Only the
  files named in `package.json` `files` ship, and `init` copies them into new
  projects. Add a new template there by name; keep local locks, approvals, host
  settings and personal roles out of it (`test/package-files.test.js` checks this).
- `examples/presets/`: small, inspectable preset examples; see [the format](docs/presets.md).
- `test/`: Node's built-in test runner; `docs/`: contracts and user guides.

Start with the [architecture](docs/architecture.md). For a new agent integration,
add a small adapter in `src/integrations.ts` following the
[adapter contract](docs/installer.md#integration-contract). Verify its instruction
discovery against official host documentation and add tests for fresh and existing
files, precedence, reruns, and exact uninstall preservation. Keep file mutation
in the shared lifecycle; routing should not change to support another host.

Example profiles belong in `.agent-profiles/profiles/`; roles belong in `roles/`.
Keep them short and illustrative. Use fictional model identities in `agents.yaml`,
not capability claims about real models. Validate reference changes with tests
and the resolver examples in [bootstrap.md](docs/bootstrap.md).

Keep changes small. Prefer the standard library and existing helpers; justify
each new runtime dependency. Cover changed behavior with a focused regression
test and update docs and the changelog when configuration, routing, or integration
behavior changes. Do not commit local caches, agent settings, or generated
packages. Review instruction-file changes as carefully as source changes.
