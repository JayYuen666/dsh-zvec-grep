<p align="center">
  <img src="https://cdn.jsdelivr.net/gh/JayYuen666/dsh-zvec-grep@main/icon.svg" width="96" height="96" alt="dsh-zvec-grep logo" />
</p>

<h1 align="center">dsh-zvec-grep</h1>

<p align="center"><em>Semantic workspace search for dsh agents: hybrid BM25 + vector + RRF over a local zg index, with a search-first gate on grep and rg.</em></p>

<p align="center">
  <a href="https://www.npmjs.com/package/@jayyuen66/dsh-zvec-grep"><img src="https://img.shields.io/npm/v/@jayyuen66/dsh-zvec-grep?style=flat-square&logo=npm&logoColor=white" alt="npm version" /></a>
  <a href="https://www.npmjs.com/package/@jayyuen66/dsh-zvec-grep"><img src="https://img.shields.io/npm/d18m/@jayyuen66/dsh-zvec-grep?style=flat-square" alt="npm downloads (total)" /></a>
  <a href="https://github.com/JayYuen666/dsh-zvec-grep/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/JayYuen666/dsh-zvec-grep/ci.yml?branch=main&style=flat-square&label=ci" alt="ci" /></a>
  <img src="https://img.shields.io/badge/license-MIT-4c1?style=flat-square" alt="MIT" />
  <img src="https://img.shields.io/badge/node-%5E24.22.3%20%7C%7C%20%3E%3D26.13.1-4c1?style=flat-square&logo=nodedotjs&logoColor=white" alt="node" />
  <img src="https://img.shields.io/badge/dsh-%5E0.4.0--rc.1-658EFF?style=flat-square" alt="dsh" />
  <a href="https://github.com/deepseek-ai/deepseek-harness"><img src="https://img.shields.io/badge/powered_by_dsh-4D6BFE?style=flat-square&logo=deepseek&logoColor=white" alt="powered by dsh" /></a>
</p>

<p align="center">
  <img src="https://skillicons.dev/icons?i=typescript,nodejs,react,vitest,githubactions" alt="tech stack" />
</p>

<p align="center">
  <a href="https://github.com/JayYuen666"><img src="https://img.shields.io/badge/GitHub-JayYuen666-181717?style=flat-square&logo=github&logoColor=white" alt="GitHub" /></a>
  <a href="mailto:cqwkkj@gmail.com"><img src="https://img.shields.io/badge/Email-cqwkkj@gmail.com-EA4335?style=flat-square&logo=gmail&logoColor=white" alt="Email" /></a>
  <a href="https://twitter.com/JayYuen666"><img src="https://img.shields.io/badge/Twitter-X%2FJayYuen666-000000?style=flat-square&logo=x&logoColor=white" alt="Twitter/X" /></a>
  <a href="./README.zh-CN.md"><img src="https://img.shields.io/badge/lang-简体中文-658EFF?style=flat-square" alt="简体中文" /></a>
</p>

---

**A [dsh](https://github.com/deepseek-ai/deepseek-harness) plugin that gives the model semantic workspace search and call-graph queries: five `zg_*` tools (`zg_search` / `zg_index` / `zg_status` / `zg_callers` / `zg_callees`) driving the local `zg` CLI (BM25 + vector + RRF, plus symbol caller/callee queries since 0.3.1), a search-first gate on grep/rg, and a settings card with daemon readiness and a rebuild button. The `zg` binary and the index stay on your machine.**

## <img src="https://api.iconify.design/lucide/shield.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> What it does

- **Five model tools, one CLI underneath.** `zg_search` / `zg_index` / `zg_status` / `zg_callers` / `zg_callees` drive the `zg` CLI through the host shell. Search and status calls default to `--mode auto` over the CLI lane: server when the daemon is ready, silent fallback to direct otherwise - nothing starts a daemon for you; with `transport=mcp`, `zg_search` may use the MCP daemon directly. Relationship queries always run on the CLI lane, with `--mode` taken from the deployment value `clientMode`.
- **A search-first gate.** In an indexed workspace, grep/rg (shell command or native tool) is refused until a successful `zg_search` has run; each search re-arms a quota for a time window. Relationship queries grant no quota.
- **A systemPrompt routing section** (`zvec-grep-routing`, order 1550) plus a `tools.guard` backstop: `zg_index` requires an explicit confirm, and every root passes one shared predicate in both guard and execute.
- **Graph index and relationship queries.** `zg_index` accepts a `graph` switch (omit to keep the saved value, off for new indexes; changing it on an existing index needs `rebuild=true`); once enabled, `zg_callers` / `zg_callees` answer incoming/outgoing call sites for a known symbol. Empty results do not prove absence (unresolved references are excluded upstream).
- **A web settings card** ("zvec-grep (zg)"): default embedding, limit, gate values, a daemon-readiness line, and a "rebuild workspace" button whose jobs live in the official host job registry.
- **No index required to start.** `zg_search` can fall back to zg's exhaustive lexical channel (the `rg` switch); a never-indexed root fails loudly instead of being indexed silently.

## <img src="https://api.iconify.design/lucide/package.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Install

```sh
dsh plugin --profile web add @jayyuen66/dsh-zvec-grep
```

Remove with `dsh plugin --profile web remove @jayyuen66/dsh-zvec-grep`. The package is on the public npm registry; no credentials, no scoped-registry line.

- **Node.js `^24.22.3 || >=26.13.1`** (24.22.3 or newer in the 24.x line, or 26.13.1 or newer; ESM-only; `engines.node` matches the host's Node support range; the host's own range still governs whether the host starts).
- **Host `dsh` on the `^0.4.0-rc.1` line.** The host reads `engines.dsh` (`^0.4.0-rc.1`) and it **decides alone** - with that field present, compatibility is judged before `peerDependencies` is ever consulted, prereleases included. Any `0.4.x` at or above `0.4.0-rc.1` passes the host gate; strict npm peer resolution starts at `^0.4.0-rc.1`. Hosts outside the window need the risk grant `dsh plugin --profile <p> allow-version <pkg>@<ver> --dsh-version <exact> --accept-risk`. The support window rolls: at publish time this package is checked against every released host version inside the window - the judgement is the host's `--dump-config` layer line for this package, while the settings card and its namespace calls are verified once in full on the release's development baseline - and re-verified once the window moves, so the version number in this bullet is not a standing promise.
- **`dependencies` holds only `@jayyuen66/dsh-plugin-shared` and `zod`** (the latter versioned through the umbrella catalog for the card's strict codec). The host packages imported by value are peers on the same `^0.4.0-rc.1` window and pinned at the same version in `devDependencies`; `@deepseek-ai/*` packages used only as types are erased at build and their runtime services are injected by the host, so they are pinned in `devDependencies` alone. `test/publish-manifest.test.ts` pins the peer set and the exact dev versions. A missing value-imported host package (`schemastery`, `typert-protocol`, `dsh-error`, `atomic-write`, and `output-retention` via shared's text helper) is a load-time `ERR_MODULE_NOT_FOUND`. `@deepseek-ai/dsh-fs-patch` is a plain runtime dependency of `dsh-plugin-shared` and is no longer duplicated in this package's peer/dev set; `fast-xml-parser` remains in `devDependencies` because shared's SVG gate uses it.
- **What ships**: `host.js`, `client.js`, `cordis.patch.yml`, `icon.svg`, both READMEs, `CHANGELOG.md`, `THIRD_PARTY_NOTICES.md`, `locale/` and `docs/`; `prepack` rebuilds the artifacts, which are never committed.

### <img src="https://api.iconify.design/lucide/arrow-down-to-line.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Shared version floor

If your profile pins `@jayyuen66/dsh-plugin-shared` with a pnpm `overrides` entry, that pin must be at least the version this package declares. A lower pin installs a copy without the names imported at runtime, and the host reports `N entries did not activate` with `does not provide an export named ...` at boot - installs fine, never loads, invisible to per-repository CI.

Bundle order matters too: from alpha.3 on, several bundles may insert the same `dsh-plugin-shared` row. Do not rely on which insertion wins; keep every inserted copy at or above the version this package declares, and upgrade mixed old/new plugin sets together. This package declares `^0.3.10`: its client stylesheets (`meta.stylesheets`) and `ProgressBar` are not in `0.3.1`, the save-path `useInvalidFields.clear({ guard })` is not in `0.3.2`, the gate engine entry `./tool/gates` used by this package's `scripts/gates.mjs` is not in `0.3.3`, the baseline read-only exports that entry now carries are not in `0.3.4`, `remoteServiceKey` from `./client` is not in `0.3.7`, and the host `0.4.0-rc.1` line starts at `0.3.10`, so do not lower the range — that would silently drop the card styles, the in-flight-save guard, the gate baseline face, or the remote service key. Treat `0.3.10` as the effective floor for releases and single-repository CI. Shared `0.3.10` is published and the umbrella catalog carries `^0.3.10`, so `verify:published` resolves the required copy as well.

## <img src="https://api.iconify.design/lucide/circle-check.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Verify it is live

1. **The layer is mounted.** `dsh --profile web --dump-config` ends with `# == @jayyuen66/dsh-zvec-grep` plus `- id: zvec-grep`. That command is the only accepted signal and is **not read-only** - read layer lines from stdout **and** check stderr separately; accept both `# == <layer>` and `# == <layer>, patched by <path>`.
2. **The tools answer.** Ask the model to run `zg_status` on the current workspace: it executes and passes zg's own output through. "Unknown tool" means the bundle layer is not mounted.
3. **The gate refuses - in an indexed workspace.** With `enforceSearchFirst` on and a manifest under `<root>/.zvec-grep/`, grep/rg is refused with the "no zg_search has run yet" message until one successful search. Without an index there is nothing to gate.
4. **The card renders.** The settings page lists "zvec-grep (zg)" with the seven editable values (including the search transport), the readiness line (empty when the probe cannot answer) and the rebuild button; a toggle plus **Save** round-trips with a 200.
5. **No host copy in the profile.** A scratch profile's `node_modules/` holds `@jayyuen66/` and no `@deepseek-ai/` directory.

## <img src="https://api.iconify.design/lucide/circle-slash.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> What it does not provide

- **No HTTP route of its own.** The card's data plane is the official Typert Remote namespace `zvecGrepRebuild` through the host `/api` gateway; auth, Host/DNS-rebinding/Origin checks and body limits are all the gateway's.
- **No CLI subcommand.** `dsh zvec-grep …` does not exist.
- **The daemon lifecycle depends on the transport.** `transport=auto` / `cli` never start a daemon (`auto` only uses MCP when a readiness probe says one is up); `transport=mcp` starts one with a random token (`zg --server on`, loopback 7999) and feeds that same token to authenticated business CLI children via env and to MCP calls as the Bearer. On unload the plugin stops the daemon it started with that token. During apply it asynchronously reads the current credential source; the first readiness probe, authenticated business CLI child process, background index, and MCP call wait for or synchronously fall back to that read, so an externally started authenticated daemon does not have to wait for self-start or the first `zg_search`. Read-only `zg --version` and `zg --help` probes use only an already loaded in-memory token and do not read the file or attach a token when none is loaded. A user-started daemon (no token by default) is only probed for readiness, never stopped.
- **Credential precedence matches zg 0.3.1's Rust command path.** When `ZVEC_GREP_SERVER_TOKEN` is present, including an empty string, it takes precedence over files. Otherwise the plugin reads `ZVEC_GREP_SERVER_TOKEN_FILE`; only when neither is set does it use the plugin-managed `<ZVEC_GREP_HOME or ~/.zvec-grep>/dsh-zvec-grep.token`. A direct token is never replaced by a file token. When an explicit token file is configured, its raw path is also forwarded to CLI, background-index, and `zg --server on` children because the official subprocess layer scrubs inherited variable names containing `TOKEN`.
- **An external token file is read-only and is never cleaned up by the plugin.** `ZVEC_GREP_SERVER_TOKEN_FILE` may contain spaces. The plugin reads it for HTTP/MCP authentication but never writes, deletes, rebuilds, or stops the daemon that uses it. A missing, unreadable, or malformed file makes the plugin's HTTP/MCP probe proceed without credentials through its existing fail-open path; the original path is still passed to zg, which reports its own explicit-file validation or read error. The raw relative path forwarded to zg is resolved by the child process against that business command's working directory. The plugin caches a token after a successful read; when the working directory changes and a relative path points to different content, use an absolute path for cross-workspace configurations. The global card probe has no specific search root, so its relative path resolves against the plugin process's current directory.
- **Malformed plugin-managed token files are rebuilt only during self-start claim.** When `transport=mcp` and the plugin claims a token for its own daemon start, a default file with invalid token content is deleted and atomically replaced. Read-only warm-up, synchronous CLI fallback, and shutdown cleanup do not delete that file. After a successful stop, the plugin removes only the default token file it claimed and created. An external token file sharing the default path remains readable, and an external daemon using it is authenticated directly. Everything else on disk is zg's business, not this package's: its index/manifest `.zvec-grep/` under the searched root, its global home `~/.zvec-grep` (config, locks, models), and embedding weights fetched per `hfEndpoint`.
- **No ripgrep dependency.** rg appears only inside the gate predicate.
- Required surfaces: `settings` / `shell` / `tools` / `systemPrompt` / `std:timer` (all in `inject`). The host `jobs` service is optional - without it the rebuild paths refuse and spawn nothing; the five tools keep working.

## <img src="https://api.iconify.design/lucide/plug.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Enabling it in dsh

- `dsh.bundle.patch` points at `cordis.patch.yml`, whose `insert:` block carries a `- id: dsh-plugin-shared` supplier row (keep it enabled; disabling it removes the cards' shared component supply) plus the `- id: zvec-grep` entry with `name: "@jayyuen66/dsh-zvec-grep"` - the **bare package name** is what makes the host scan the client half. The card components come from the shared client row, externalized as `@jayyuen66/dsh-plugin-shared/client`; the host module table provides `react`, `zod` and that shared row. Bundle installation goes through pnpm (>= 12.3.0).
- A missing injected surface keeps cordis from activating the entry (startup diagnostic: `pending (waiting for service: …)`); a malformed ctx throws `required services … missing` from apply.
- The two delivery paths - a dshmarket hot-mounted `mkt-*` include and the bundle layer - can resolve to the same module and run `apply` twice in one scope. The second assembly claims a private instance service and stands down with a single `console.warn`; the five tools, the prompt section and the `zvecGrepRebuild` namespace stay with the registered copy, and the lock is released when that fiber unloads.
- The card is registered in the `plugins.bundle.config` slot keyed by the **bundle package name**; the settings namespace and `configForms` reads stay the bare entry id `zvec-grep` (implicit registration by entry id).
- The rebuild read surface is installed on the apply fiber - no `webServer` dependency, no child fiber. On a TUI host the service still registers; the card simply has nowhere to render.
- The status poll is the client's own timer (2000 ms), not a server push; every read answers a result object, never a thrown error.
- Deployment defaults go on the registration line's `config:`; precedence is card runtime value > row config > schema `.default()`.

## <img src="https://api.iconify.design/lucide/search.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Tools exposed to the model

Output is plain text; timeouts 5 min (search / callers / callees) / 10 min (index) / 60 s (status); stdout capped at 400000 bytes, truncated to the tail with a note. Sandbox runner failure, policy denial and a genuine zg failure are told apart; incomplete results are flagged. A `root` must be a string, and the constructed command is capped in UTF-8 bytes (not code units): a non-string root or an over-long command is refused instead of falling back to the session's working directory or hitting the OS argument limit. The `zg_search`, `zg_callers`, and `zg_callees` parameter descriptions state the `1-50` range. The current dsh tool JSON Schema subset does not support numeric `minimum`/`maximum` keywords, so execution-time validation is the enforced boundary and reports the allowed range. A silently clamped count would read as the truth about this search; omit it for the default.

### zg_search

- At least one of query / queries / fts / vector (32 routes max, 4000 chars each); the four filter fields (`globs` / `insensitiveGlobs` / `fileTypes` / `excludedFileTypes`) take a single string or an array (128 items, 1024 chars each). On the daemon (MCP) lane `globs` and `insensitiveGlobs` are merged into one ordered rule array sent as `globs` (upstream HEAD removed `insensitiveGlobs`; both combined are capped at 128 rules); the CLI lane still emits `--glob` / `--iglob` separately.
- `symbolTypes` is zg's closed set, **lowercase only** (`alias` / `class` / `enum` / `function` / `interface` / `module` / `value`, at most 7 items); invalid values are refused before the command is built, without case folding.
- `preview`: `none` / `short` (default) / `full` / `detail` (new in 0.3.0: symbols, signatures and ranges, grouped by file). `refresh`: `wait` (default) / `off` / `background` - `background` needs a **ready daemon** and is refused before the command is built when there is none (the way out is `zg --server on`, or unpinning `clientMode` from `direct`).
- A **hit summary** at the tail reports distinct locations after dedup (the identity is the text after the `#N` header line, with the `score=` decoration stripped) - one location hit by several groups is counted once. A group at exactly `--limit` is an observation only; zg gives no truncation signal.
- `trace` passes through `--trace` (per-hit recall routes, ranks, scores); the dedup key strips the score, which differs per group.

### zg_callers / zg_callees

- New in 0.3.1: symbol relationship queries. `zg_callers` returns incoming call sites for a known symbol (caller definitions and call-site locations in the caller files); `zg_callees` returns outgoing call sites (callee definitions and call-site locations in the caller file). The model should obtain an exact symbol name first (e.g. via `zg_search`); empty results do not prove absence.
- `symbol` is required, 1–1024 Unicode characters after trimming (`MAX_SYMBOL_CHARS=1024`, counted as code points like zg's `chars().count()`); `root` is optional with the same rules as the other tools. The command shape is fixed as `zg --callers|--callees --limit N [--glob x]... [--iglob y]... --mode <mode> -- '<symbol>' '<root>'`: every flag precedes `--`, symbol and root follow it, so a symbol starting with `-` is not parsed as an option by clap. When `experimentalHeadCli` is enabled, `zg_definitions` additionally maps to HEAD's `zg --find-definition` and accepts `preview=short|signatures|full`; the default remains `short`.
- `limit` defaults to 20 (`DEFAULT_RELATIONSHIP_LIMIT`), its parameter description states `1-50`, and runtime validation refuses other values; `globs` / `insensitiveGlobs` follow the same path-filter rules as `zg_search`. These calls always use the CLI lane and grant no grep/rg quota.
- Graph indexing is required: without it zg reports `ZG.ENGINE.UNSUPPORTED` (graph support is disabled). Enable it only with user authorization via `zg_index` `graph=true`, together with `rebuild=true` for an existing index.

### zg_index

- `confirm` is required and must be true (rejected twice, by the required check and by the guard). Building never happens implicitly.
- `graph` is a tri-state boolean: omit to keep the saved value (off for new indexes), explicit `true` enables graph indexing, explicit `false` disables it; changing it on an existing index requires `rebuild=true`, while a first-time index can pass `graph=true` directly. Graph indexing happens only with user authorization.
- Scan-rule flags `hidden` / `noIgnore` / `nestedGit` / `follow` are saved tri-state values: `true` emits the bare flag, `false` explicitly emits `--hidden=false` / `--no-ignore=false` / `--nested-git=false` / `--follow=false` to clear the saved value, and omitting keeps the saved value (zg CLI supports `=true|false` on these flags since 0.3.1).
- `background=true` spawns the zg process, registers it in the host job registry, attaches the timeout reaper and **returns a job id immediately**. It reuses the **same** spawn/register/claim steps as the card (one shared function), the per-root claim is mutually exclusive across both entry points, and without a job registry it **does not spawn at all**. Until it settles, search on that root waits and retries, and the gate is suspended.
- An explicit embedding goes through an **assembly-time allowlist** derived from actual zg capability: `zg --help models` is probed for zg 0.3.1 and newer (including an experimental probe on an unknown or older build), and the parsed output is cached for 10 minutes, including a failed probe. When help is unavailable, the known version table is used; without a newer release or `experimentalHeadCli`, the fallback is the released 0.3.1 table of 12 local and 3 remote `qwen/*` models. HEAD-only entries such as `local/embeddinggemma-2` and `qwen/qwen3.7-text-embedding-flash` are not exposed to a 0.3.1 CLI unless actual help output, a newer release table, or the experimental override proves them. Custom `http/<name>` references (defined in `models` of zg's global `~/.zvec-grep/config.json`) additionally require the version capability or `experimentalHeadCli`, and `allowRemoteEmbedding` remains required. The low-level command builder defaults to the same 12-plus-3 baseline rather than the static superset of recorded HEAD models and HTTP references; direct callers must supply a runtime-resolved or explicitly experimental catalog to use either. The settings card receives the same resolved catalog from the rebuild roots endpoint and falls back to the 0.3.1 baseline when probing fails; a currently saved `http/...` value is still displayed for compatibility but is not offered as a new choice. Anything else is refused. Switching embedding only takes effect with `rebuild=true`.
- New index options matching un-released zg HEAD: `indexDir` (absolute path, `--index-dir`; saved in zg's global config `workspaceStorage` map), `ftsLang` (`--fts-lang`), `ftsTokenizer` (`--fts-tokenizer`), `ftsFilters` (string or array, comma-joined `--fts-filter`; an empty array sends an empty string to clear the base filters), `autoCodeFilter=false` (`--no-auto-code-filter`; `true` omits the flag), and `ftsExtraParams` (plain JSON object, `--fts-extra-params`; an empty object clears). The plugin probes `zg --help index` (cached 10 minutes) and refuses any requested option the installed zg does not advertise, naming the missing flag; `drop=true` rejects all of them as index-side parameters. The search-first gate reads zg's global `workspaceStorage` mapping to locate externally stored manifests. Disk manifests are accepted at the recognized format floor `indexVersion >= 2`; whether an index is stale and must be rebuilt is decided from actual `zg status` output (`indexVersion`/`index_version`, a `rebuild required` marker, or an upstream version-mismatch error), not from a guessed pre-release zg version. In zg 0.3.1, an old `manifestVersion: 1` index can be marked rebuild-required in normal status without a version number; `--debug`, indexed search, or relationship queries expose the `1 → 2` incompatibility and rebuild command. `zg_status` appends executable rebuild guidance when status reports that the index must be rebuilt.
- `resetPaths=true` clears the inherited file-selection settings and composes with this call's filters; it is refused together with `drop`.
- `drop=true` refuses every index-side parameter (filters, rebuild, embedding, depth, …) instead of silently ignoring it; the command then contains only the deletion.
- `ignoreFiles` entries must name an existing, readable file. A missing or unreadable path is rejected before zg runs; upstream would otherwise fail the whole index and leave that tree's index state broken.

### zg_status

- root + checkReady, for diagnosing a missing/failed/cancelled index or watching progress. The report covers Coverage / Embedding / FTS / Storage and graph support status; it is passed through verbatim.
- `checkReady=true`: the report still goes to stdout and only the exit code expresses readiness - not-ready is a conclusion, not a failure. The report is returned verbatim with one appended line; an empty report with a non-zero exit still throws.
- For an old 0.2.x manifest (`manifestVersion: 1`), zg 0.3.1 normal status shows `Coverage Unavailable (rebuild required)` and exits 0 without printing the version. `zg --debug` adds `unsupported index version 1; expected 2`; indexed search uses a fixed incompatible-index report with `zg --index --rebuild <root>`, while relationship queries emit `ZG.ENGINE.INDEX_INCOMPATIBLE` and the same rebuild help. The plugin preserves zg's output and appends the equivalent `zg_index(..., rebuild=true)` action.
- While a rebuild of the same root is running, the tool returns the rebuild projection and starts no subprocess.

### The rg switch

- `rg` unset: with no index in the workspace **or any ancestor**, the search falls back to exhaustive matching with a prepended note ("literal line matches, not semantic ranking"). `rg=true` forces it; `rg=false` refuses the fallback (zg then reports `WORKSPACE_INDEX_NOT_FOUND`).
- Exhaustive search grants **no** grep/rg quota: it reads no index. Flag conflicts (`preview` / `refresh` / `symbol-type` / `prefer-symbol` / `fuse` / `fts` / `vector`, `trace`, plus a non-empty `queries` - the exhaustive channel takes a single `query` as the pattern) are refused at assembly time with the conflicts listed; there is no hit summary (no `hits:` lines to count).

### Root rules

- `root` is optional in all five tools (defaults to the session's active working directory — the live `workingDirectory` when the host service provides one, `header.cwd` otherwise; after a `cd`, a relative root still resolves against the current directory). Validation: absolute path starting with `/`, lexically normalised; empty/non-string/NUL/relative/escaping `..` and `/` itself are refused; a missing directory is reported as such, not as a spawn ENOENT.
- A root that is neither the current session's working directory nor a daemon-observed session directory passes only via the "ancestor or descendant" branch of the shared predicate (`judgeRoot`). The observed-workspace whitelist used by the card's rebuild records only session working directories seen through `trackObservedRoot` (the guard and the run sites). A root approved for one tool call is not added to the whitelist, so a later call runs the same predicate and asks again when the approval switch is on. Guard and execute share the predicate - nothing is refused twice with different wording.

## <img src="https://api.iconify.design/lucide/ban.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> The search-first gate

- **What counts as searching**: after quote/comment-aware tokenising of a bash/pwsh command string, grep/egrep/fgrep/rg at a command position, plus the native grep tool. `--help` / `--version`, `echo "grep x"` and commit messages do not.
- **Quota per "session x index root"**: each successful, **index-reading** `zg_search` re-arms `grepBudgetPerSearch` calls valid for `unlockWindowMin` minutes (an exhaustive lexical fallback also "succeeds" but grants no quota); the index root is the root itself or its nearest indexed ancestor (up to 8 levels up). The gate yields only when the host supplies a step-admission view (`toolStep`) without `zg_search` in it - hosts that provide no admission info keep the plain criteria.
- **Partitioning uses the root session** (walked up `header.parentSession`): the main agent and its subagents **share one quota**. Degradation never throws - a missing parent stops at the last known hop, a cycle stops before the first repeat.
- **Step admission stands the gate down**: when the host supplies a `toolStep` and this step's view does not admit `zg_search` (a restricted subagent or a conditional-tool step), grep/rg are not blocked - requiring a call this step cannot make is a dead end. Hosts without step admission keep the old criterion.
- **"Indexed" means `<root>/.zvec-grep/manifest.json` exists *and* parses** with an integer `indexVersion` of at least 2 (measured as 2 since 0.3.0; the old `manifestVersion: 1` shape is not accepted) and `sourceRoot.recordedPath` equal to this directory after normalization (with `/private` stripped on both sides on macOS). The directory name alone is not enough - it is also zg's global home (`~/.zvec-grep`), and an existence-only check misreads a truncated or foreign manifest as "indexed", deadlocking both search and the gate. This is the plugin's usable-index routing criterion, not a claim that zg has deleted the old index: zg 0.3.1 marks it rebuild-required, and explicit `rg=false` or a relationship query surfaces the incompatibility and rebuild command.
- The observed-root whitelist and the unlock table live in bounded memory (64 roots / 256 partitions) with touch-on-hit, expiry-then-LRU eviction; whitelist entries carry a one-day validity. The whitelist contains session working directories observed by the daemon, which can come from any session of that daemon; an approval for a single explicit-root call does not create a whitelist entry.
- `enforceSearchFirst=false` disables only the gate; the confirm and root backstops stay.

## <img src="https://api.iconify.design/lucide/sliders-horizontal.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Settings

Namespace `zvec-grep` equals the settings entry id; the schema has 19 fields with built-in defaults, 7 of them volatile and on the card. Every visible field carries a one-line hint in the host's language. Defaults, ranges, and effects stay on the card, so this README does not keep a second field table that can drift. `defaultLimit` is the concise exception: the card validates 1–50, and the value sets the default hits per result group when `zg_search` omits `limit` (default 10).

An out-of-range numeric draft never reaches `onChange`, so **Save** is blocked while any numeric field is invalid; **Revert** stays enabled, and the save bar names the reason.

**Quota semantics.** Each successful index-reading `zg_search` re-arms `grepBudgetPerSearch` grep/rg calls for `unlockWindowMin` minutes, partitioned by root session × index root. Exhaustive lexical search and file listing grant no quota. A same-root rebuild temporarily allows in-scope grep/rg without consuming quota, and a step whose admission excludes `zg_search` is not forced to call it.

**Transport and daemon security.** `transport=auto` uses MCP when a daemon is ready and CLI otherwise; `cli` never starts one; `mcp` starts and owns a daemon when absent, with no silent CLI fallback. The default endpoint is loopback `http://127.0.0.1:7999/mcp`; `clientMode` separately controls the CLI's `--mode`. Credential precedence is direct `ZVEC_GREP_SERVER_TOKEN`, then explicit `ZVEC_GREP_SERVER_TOKEN_FILE`, then the plugin's default token file. A self-started daemon's random token is persisted with mode 0600 and shared through CLI env plus the MCP Bearer. An externally started daemon reusing the default file or using `ZVEC_GREP_SERVER_TOKEN_FILE` is read back during apply and supplied to the first `zg_index`, `zg_search`, relationship query, status query, and background index invocation; the explicit file path is also forwarded to zg children. Read-only version and help probes do not need credentials and do not perform a fresh token-file read when the token is not already in memory. A missing, unreadable, or malformed external token file leaves the HTTP/MCP probe on the existing no-token path and never blocks loading; the external file is not deleted or rebuilt. Only the plugin-managed default file is rebuilt when a self-start claim encounters malformed content. A user-started daemon is only probed, never stopped.

**Rebuild is not a setting.** The card calls `zvecGrepRebuild.roots()`, `rebuild({ root })`, and `status({ jobId })` through the host gateway. `rebuild` returns a `jobId` (or `reused: true` for the same-root running job), and `status` polls that job. This Remote path does not pass through tool admission, so explicit-root approval does not fire; the observed-root whitelist and same-root lock guard it. A one-call approval of a tool root does not make that root a rebuild candidate: `roots()` lists only daemon-observed session directories. Without the host job registry it refuses and spawns nothing.

There are also **non-volatile deployment values**, 12 of them off the card; the row `config:` in `cordis.yml` is the only way to change them: `searchTimeoutMs=300000`, `statusTimeoutMs=60000`, `indexTimeoutMs=600000`, `stdoutMaxBytes=400000`, `rebuildWaitMs=120000`, `clientMode=auto`, `daemonUrl=http://127.0.0.1:7999/mcp`, the remote-embedding trio, `requireApprovalForExplicitRoot`, and `experimentalHeadCli=false`. The last switch exposes unreleased HEAD CLI surfaces (`--rg --rev`, `--find-definition`, `--image`/`image=<model>` and version-gated HTTP models); they are source-verified but **not runtime-verified against the bundled zg 0.3.1**, and are absent from tool schemas and the card until explicitly enabled. Card fields use card runtime value > row config > `.default()`; deployment-only values use row config > `.default()`.

### Remote embedding

Off by default: `allowRemoteEmbedding=false`, `remoteEmbeddingEndpoint=""`, `remoteEmbeddingApiKeyFrom=""`. While off, an explicit embedding must be in the resolved local catalog. Once open, remote qwen entries present in the resolved catalog plus capability-gated custom `http/<name>` references are accepted; the released 0.3.1 catalog has three qwen models and HEAD-only models are not exposed unless their help/version/experimental gate passes. The low-level default catalog does not include HTTP references or HEAD-only models, and a saved HTTP value remains only a compatibility display unless the runtime catalog or explicit experimental path authorizes it. Workspace content leaves the machine, and zg still requires `--allow-remote` or a one-time grant such as `zg --auth grant <root> --capability embedding --scope workspace`.

- Endpoint and credential reach zg only through `ZVEC_GREP_ENDPOINT` / `ZVEC_GREP_API_KEY`, never argv.
- The credential field holds the **name** of the host env var carrying the secret, not the secret; the host scrubs inherited KEY/SECRET/TOKEN names, so only an explicit forward reaches zg.

### Asking before an explicit root

`requireApprovalForExplicitRoot=false` by default. When on, an explicit `root` that would pass via the ancestor/descendant branch triggers one user confirmation through `tools/pre-execute` and `ctx.approval`. The session workspace itself and a daemon-observed session directory do not ask; invalid or out-of-scope roots stay refused. The approval is scoped to the current tool call and is not saved as a whitelist entry or a reusable grant: the next call runs the same predicate and asks again when it meets the ask conditions. `never` presets reject deterministically, delegated subagents are pinned to `never`, and a missing approval service fails closed. The confirmation only ever adds a step and does not widen the root scope.

## <img src="https://api.iconify.design/lucide/cpu.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> External dependency

- The binary dependency is **zg** (`npm install -g @zvec/zvec-grep`). Not on PATH → exit 127 → "zg is not installed or not on PATH", kept separate from "the sandbox runner never started".
- Upstream is `@zvec/zvec-grep` (provides the `zg` bin), repository https://github.com/zvec-ai/zvec-grep, **Apache-2.0**. This package shells out to the CLI; it contains and redistributes no upstream source.
- Version floor `0.3.1` (`MINIMUM_ZG_VERSION` in `lib/zg-version.ts`): 0.3.0 is the first release of the Rust rewrite's breaking CLI shape (`--index` / `--status` / bare words / `--server`), and 0.3.1 adds `--callers` / `--callees` relationship queries, `--graph` graph indexing, and `=true|false` values for saved scan-rule flags. Below it the plugin stops before dispatch and names the actual version - older releases parse the same argv as something else or reject `--graph` / relationship flags.
- Local embeddings load through zg's backends (qwen3/embeddinggemma via llama-cpp, potion-* via model2vec, bekko via int8 ONNX, the rest via transformers-js); weights download with `HF_ENDPOINT` injected from `hfEndpoint`. The released 0.3.1 local catalog carries 12 models (including `local/bekko-256-int8`, 256 dimensions) and the remote catalog carries 3 qwen models. `local/embeddinggemma-2` (768 dimensions) and `qwen/qwen3.7-text-embedding-flash` (1024 dimensions) are HEAD-only data and remain hidden unless the installed CLI help, a newer release table, or `experimentalHeadCli` proves the capability.

## <img src="https://api.iconify.design/lucide/server.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Daemon (server mode)

- Direct and server are **two capability surfaces**, not a speed knob: direct cold-loads the embedding model on every query; watcher-driven incremental refresh, `refresh=background` and a resident model pool exist only in server mode. Upstream probes readiness for `auto` but never starts a daemon.
- Whether this package starts one follows `transport`: `auto` / `cli` never do; `mcp` starts a daemon with a random token (`zg --server on`, on `daemonUrl`'s host:port; default loopback 7999) and feeds that same token to authenticated business CLI children via env and to MCP calls as the Bearer. On unload it stops the daemon **it started** with that token. A user-started daemon (no token by default) is only probed for readiness, never stopped. Direct `ZVEC_GREP_SERVER_TOKEN` takes precedence over `ZVEC_GREP_SERVER_TOKEN_FILE`, which takes precedence over the plugin's default file. An explicit external file is read-only and never enters O_EXCL claiming, malformed-file rebuild, or shutdown cleanup. The plugin-managed token is persisted at `<ZVEC_GREP_HOME or ~/.zvec-grep>/dsh-zvec-grep.token` (0600): apply starts a read-only warm-up, and the first probe or authenticated child spawn shares the in-flight read (with a synchronous file fallback when the business command starts first); a crash/restart or another host reads it back, and concurrent cold starts converge on one token through an O_EXCL claim instead of overwriting a valid file. The claim path is the only path that deletes and rebuilds a malformed default file.
- **Several agents can search at the same time.** A host coalesces its own cold start into one `zg --server on`; multiple hosts sharing `ZVEC_GREP_HOME` share the singleton daemon (upstream `instance.lock`; a duplicate start exits 0 with the same PID). Each concurrent tool call uses its own MCP session - one zg session handles one `tools/call` at a time - and idle sessions are reused, so agents do not queue behind each other. Only an index rebuild holds the workspace write lock; searches wait for it up to `rebuildWaitMs` (that is the one bounded wait, not startup). Different `ZVEC_GREP_HOME` values mean different daemons, so give each one its own `daemonUrl` port.
- Readiness is **explicit**: before the first handshake the token loader has completed, and the result of one MCP initialize request against `daemonUrl` (plain HTTP POST with Bearer when a token is available; HTTP 200 + `mcp-session-id` = ready) is cached for 60 s. A network error, timeout or non-200 (401 included - a token mismatch or a different `ZVEC_GREP_HOME` token path is not ready) counts as "not ready", never an infrastructure error; it gates `refresh=background`, and is echoed once in `zg_status` output and once on the card. The probe is issued by the `roots()` read, `zg_status`, and `backgroundSupportFor`, and never goes through the shell sandbox, so a host-side daemon stays visible even under PID-namespace isolation.
- The card's `serverReady` is `true` / `false` at the card layer — a failed or erroring probe counts as `false` ("probe failure means not ready"), so the readiness line always renders. `undefined` only survives inside the raw `roots()` payload of an older card snapshot; the live card folds it to `false`. To run a shared daemon manually, use `zg --server on` in a terminal.

## <img src="https://api.iconify.design/lucide/boxes.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> The background job surface

A "rebuild workspace" run is one **unowned** job in the host's `ctx.jobs` (`kind: "zvec-grep-rebuild"`, id `zvec-grep-rebuild-<hex>`). Consequences:

- **The model can see it.** The official `job_list` / `job_output` / `job_kill` tools list the rebuild (exit code / signal in `detail`, same shape as the host's bash tool); output rides the official pull source, so the ring advances even with the panel closed.
- **Unowned means visible to every session** - a known, accepted exposure of adopting the official registry; rolling the adoption back is the only way to close it. The `status` read still answers only this package's side table.
- **Two more status words**: `stopping` (cancellation issued, not settled - shown as still running) and `failed` (the registry's own verdict, with its own message).
- The output ring keeps **UTF-8 bytes** (measured host default 262144) while the card's tail window counts **UTF-16 code units** - for CJK output the window is about 1/3 smaller than before the adoption. "Truncated" means the ring evicted its head; "buffer overflow" means bytes are really gone. The timeout notice and sandbox facts are synthesized at projection time, never written into the ring, and polling folds a reloaded registry's "unknown job" into a refusal instead of throwing through.

## <img src="https://api.iconify.design/lucide/lock.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Data and privacy

| Aspect | Content |
| --- | --- |
| Written to disk | One token file is written only when a self-start claims it at `<ZVEC_GREP_HOME or ~/.zvec-grep>/dsh-zvec-grep.token` (mode 0600), and removed after a successful stop of a daemon this package started. Credential loading only reads an existing file. Everything else is zg's: the `.zvec-grep/` index directory under the searched root, its global home `~/.zvec-grep` (config/locks/models) and the embedding-weight cache; nothing lands in the host data directory |
| What it reads | The index probe: one existence check plus one manifest read |
| Network | Only the embedding-weight download driven by `hfEndpoint`, performed by zg. Remote embedding is off by default and is a deployment decision |
| Secret exclusion | Excluded by default, case-insensitively and after your own path rules: `*.pem` / `*.key` / `*.p12` / `*.pfx` / `*.keystore` / `*.jks` / `*.ppk` / `id_rsa*` / `id_ed25519*` (excludeSecrets=false to allow). Extensionless key files are not covered - declare them via ignoreFiles |
| Hidden files | Skipped; ignore files honoured, unless noIgnore is set |
| Echoes | Bounded: stdout over the cap keeps the tail; the last 400 chars of stderr are appended. Only recognised indexing progress is dropped from stderr - degradation notices, lock conflicts and any unrecognised warning are kept; `Indexing complete` matches on whole-line equality so the partial-failure variant is never swallowed |
| Rebuild paths | Model-side `zg_index` (rebuild=true, confirm=true) or the card button; deleting is `zg_index` with drop=true. On unload the side table is reclaimed and running jobs are killed through the registry |

## <img src="https://api.iconify.design/lucide/triangle-alert.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Known boundaries

- **Windows hosts are supported** with drive-letter/UNC roots and `pwsh` command quoting; see the Support surface section for the exact boundary.
- **Extensionless key files** are outside the secret-exclusion rules; `id_rsa*` / `id_ed25519*` cover only the OpenSSH default names.
- **An unowned rebuild job is visible to every session** - accepted exposure of the official job registry.
- **The CJK output window shrank about a third** with the official ring (UTF-8 bytes vs UTF-16 code units).
- **zg failures without a `Code:` line cannot be attributed by code**; such replies carry a pointer to `--debug` (not passed by default - it would bloat the bounded echo these tools share).
- **Exhaustive search grants no quota and no semantic conclusion**; every automatic fallback says so up front.
- **The ask switch has three dead ends** (never-ask presets, delegated subagents, no approval service) - spelled out under Settings, not hidden.

## <img src="https://api.iconify.design/lucide/circle-help.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> FAQ

| Question | Answer |
| --- | --- |
| grep/rg refused with "no zg_search has run yet" | The search-first gate; run zg_search. Quota spent or expired - re-search with a sharper query to refresh it, no need to disable the plugin. |
| Search times out | Default `--refresh wait` refreshes synchronously; narrow with globs/fileTypes, lower the limit, or start the daemon - direct mode cold-loads the embedding model on every call, which is why that budget is 5 minutes. |
| "the zg index lock is held by another operation (operation=...)" | The lock holder is not a rebuild (an index refresh is the usual one), and this command does not wait for it - such an operation can run very long, and queueing behind it would be unbounded. Retry later, or query again once it settles; only a rebuild-owned lock waits and retries automatically. zg's original failure text is appended, so you can read which lock it was. |
| Rebuild refused with "not in the workspace whitelist" | That directory is not a session working directory observed by this daemon. Start a session in it first; approving an explicit root for a single `zg_*` call does not add it to the rebuild whitelist. |
| Card reports a failed rebuild although zg looks finished | Success is "completed with exit 0" - exit 127 (zg missing) also lands in completed; read the output tail. |
| A root that was never indexed | zg_search fails loudly; building happens only via zg_index on an explicit request. |
| Changed the embedding but semantic hits are missing | Switching embedding takes effect only after a rebuild with rebuild=true. |

## <img src="https://api.iconify.design/lucide/wrench.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> Development

```sh
pnpm install
pnpm run check   # check:pre (gates, source only) → both bundle builds → vitest with coverage → check:post (coverage, assembly)
pnpm run check:ci  # same chain without the trailing check:post — what CI runs; local assembly evidence is recorded with record --live
```

- CI runs `check:ci` on ubuntu / Windows (exactly `check` minus `check:post`); the `coverage` gate and assembly smoke stay local to `check`. Root rules and command-line quoting cover POSIX and Windows, and the win32 fixtures run on every host.
- Tests come in three tiers: `test/*.test.ts` (unit + mocked host context), `test/integration/*` (real host services driven through `ctx.tools.execute()` / actual `fetch`), and `test/e2e/zg-cli.test.ts` (no plugin, no mock - the built command lines against the **real zg CLI**). Host-contract bugs surface in the middle tier: a mocked context can only agree with what this package already believes.
- `test/integration/*` and `test/e2e/zg-cli.test.ts` need a real `zg` on PATH. `test/zg-available.ts` runs `zg --version` once and requires at least 0.3.1 - a bare `existsSync` was not enough (a shim whose binary was gone exits 126 and still "exists"). When that probe fails, the vitest config layer drops both layers from collection and says so at evaluation time; the unit tier still runs. CI installs a pinned `zg` (`ZG_VERSION` in `.github/workflows/ci.yml`), so both layers really run there.
- Coverage is **100%** across four metrics over the opted-in surface (`host.ts` + `lib/**` + the two card-side sources `src/ui-messages.ts` / `src/rebuild-reader.ts`); only the pure browser entry `src/client-entry.ts` stays outside the denominator and is exercised through the bundle.
- `host.js` / `client.js` are not committed; `prepare` / `prepack` rebuild them and two tests compare the on-disk bundle against an in-memory build byte for byte. Never hand-edit the bundles.
- Manifest gates (`test/publish-manifest.test.ts`) guard the published surface: entry targets covered by `files`, host packages out of `dependencies`, `dsh-*` pinned exactly, no local paths in artifacts. `test/dist-size.test.ts` budgets bundle bytes; `test/readme-parity.test.ts` keeps both READMEs structurally in sync.

## Feedback

Issues and pull requests are welcome: [https://github.com/JayYuen666/dsh-zvec-grep/issues](https://github.com/JayYuen666/dsh-zvec-grep/issues).

If a plugin fails to boot, include the dsh host version, the profile install shape, and the browser console line. The `missed the module table` line is especially useful: it tells us whether the shared client row was materialized.

## <img src="https://api.iconify.design/lucide/scale.svg?color=%23658EFF&height=22" height="22" width="22" align="absmiddle" alt="" /> License

MIT - see [LICENSE](LICENSE). Source at [github.com/JayYuen666/dsh-zvec-grep](https://github.com/JayYuen666/dsh-zvec-grep). Issues go to that repository's tracker.

The `zg` CLI is upstream `@zvec/zvec-grep`, licensed **Apache-2.0**. This package contains no upstream source and bundles no upstream license text; if you redistribute the two together, keep each project's notices intact. [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) records that boundary.
