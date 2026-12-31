# Session records

A standard session record captures the selection AP resolved. It includes
- the stamp digest of its resolution;
- the model, role, host and project;
- the client (for MCP, the host's name and version);
- the package versions it selected;
- anything the [trust policy](trust.md) withheld.

This lets you tie a session's behavior, or an evaluation you ran in it, back to
the exact profile state. This is phase 7 of #38.

Records are **opt-in** and **machine-local**. They live under
`~/.agent-profiles/sessions/`, or the folder named by `AGENT_PROFILES_SESSIONS`.
Nothing is written to the project or the store.

## Omit the client name and version

Start the server with `agent-profiles mcp --record-sessions --redact-client`
or add both flags to your existing MCP arguments. Restart the server. New
management and invocation records keep `client` null. Routing still uses the
client identity. The flag requires recording and has no effect on older files.
Paths, model names, package metadata and fingerprints can still identify a
project. Even an ID with valid syntax may carry identifying information.

## Share a diagnostic summary

**0.93.0 development preview.** To share counts in an issue, run
`agent-profiles sessions --share` in the project. This prints JSON locally
and sends nothing. It counts sessions, ordinary resolutions, unavailable
stamps, initial skill responses and recovery pages. The default covers the
latest 20 matching sessions. Unreadable records are skipped. A prepared
response does not prove the client received it.

After release, upgrade with `npm install --save-dev --save-exact @guisam/agent-profiles@0.93.0`
and restart the MCP server using the updated installation. No configuration
migration is needed. New records use a fixed stamp error code and omit
malformed model IDs. Old logs remain unchanged. Keep raw logs private.

Use `--limit N` to adjust the session count or `--all` to include every
project. For a shared MCP process the default counts only entries for the
selected project. `--share` takes precedence over `--json`, including when
reading older records. Only share the successful JSON output. CLI errors
can contain paths. To remove older records, delete the relevant local files.

Model IDs must start with an ASCII letter or digit and use up to 128 ASCII
letters, digits or characters from `._:/-`. Other values are recorded as
`null`. The original value is still used for routing.

## Invocation history

For `mcp --invoke-skill`, [enable delivery history](mcp.md#review-delivery-history-0900-unreleased)
to capture prepared responses and recovery pages. These entries use `via: "invoke"`
and carry a delivery receipt summary instead of a configuration stamp.
Only packages in the returned skill graph are listed. The standard resolution
fields below describe management and CLI sessions.

## Turning it on

**MCP server:** add `--record-sessions` to the server's arguments. For Claude
Code, edit the `args` in `.mcp.json`:

```json
{
  "mcpServers": {
    "agent-profiles": {
      "command": "npx",
      "args": ["--no", "agent-profiles", "mcp", "--host", "claude", "--record-sessions"]
    }
  }
}
```

One record file is written per server process, which for Claude Code is one per
session. It gets an entry for:
- the bound instructions at start (`bound`), when the server was started with
  `--model` or `--role`;
- each `resolve` or `explain` call, for example after compaction or a model
  change.

**CLI:** `agent-profiles resolve --record-session …` writes a one-entry record
(`cli`). It's for shell bootstraps and scripts.

Writing a record never fails a resolution. If the folder can't be written, the
server prints one warning on stderr and carries on.

## Reading records

```sh
agent-profiles sessions                 # this project's sessions, newest first
agent-profiles sessions --all           # every project
agent-profiles sessions --limit 50 --json
```

Each record (`--json`) holds:

| Field | Meaning |
| --- | --- |
| `id`, `startedAt`, `source` | the record, when it started, and `mcp` or `cli` |
| `agentProfiles` | the Agent Profiles version that wrote it |
| `client` | the MCP client's name and version, as the host reported it |
| `resolutions[]` | one entry per resolution (see below) |

Each resolution holds:
- **`at`** and **`via`:** when it happened, and whether it came from `bound`,
  `resolve`, `explain` or `cli`. A `bound` entry records the selection a bound
  MCP server validated at start. Since 0.19.3 the server's instructions carry no
  profile text, so it is not evidence that anything reached the agent; a later
  `resolve` entry is.
- **The selectors:** `root`, `host`, `model`, `role`, and the resolved `profile`.
- **`stamp`:** the stamp digest of the configured selection. It's the same digest
  `agent-profiles stamp` would record with the same selectors. If it couldn't be
  computed, `stampError` is `stamp-unavailable` in new records. Older records may contain raw error text.
- **`configuration`** (since 0.22.0, #98): `{mode: "committed"}`, or, with a
  [project adapter](project-adapter.md#stamps-verify-diff-and-evidence),
  `{mode: "composed", digest, adapter: {label, referenceDigest}}`. `digest` is the
  composed configuration digest that the adapter lock covers (`null` if no stamp
  could be computed). Treat results from different modes or different digests as
  different configurations. Records written before 0.22.0 have no
  `configuration` field.
- **`packages`:** each selected package's skill, name, version, sha256 and
  revision digest.
- **`withheld`:** skills the trust policy left out, with the reason.
- **`requested`:** skills loaded by `--skill` or `skills`.

## Checked live

Checked on Claude Code 2.1.318, Windows 11, on 2026-11-06, with Agent Profiles
0.18.0 and `--record-sessions` in `.mcp.json`. One session called `resolve`, and
`agent-profiles sessions` showed:
- one record with the client `claude-code 2.1.318`;
- a `resolve` entry `implementer × claude-opus-5-5 × claude → constrained` with
  its stamp digest and `@ap-live/security-review@1.1.0`.

The file was written under `~/.agent-profiles/sessions/2026-11-06/`, and nothing
was written to the project.

## Limits

- **Stamps aren't stored.** A record keeps the digest and the selection; the
  stamp itself goes into the store only if you run `agent-profiles stamp`. The
  record is enough to see which versions ran, but `verify <digest>` works only for
  retained stamps.
- **No transcripts.** A record says what the session was given, not what the model
  did with it.
- **Host session IDs aren't known.** The MCP server can't see the host's session
  ID, so a record is identified by its server process. A SessionStart hook sees
  the session ID but not the model, so it can't compute the stamp.
- **Removal is manual.** Records are never pruned; delete old day folders yourself.
