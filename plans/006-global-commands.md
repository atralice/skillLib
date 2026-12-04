# Plan 006: An agent can add, remove and list global skills from the CLI

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before you go to the
> next step. If a "STOP condition" occurs, stop and report. Do not improvise.
> When done, update the status row for this plan in `plans/README.md`, unless
> a reviewer dispatched you and told you they maintain the index.
>
> **Drift check (run first)**: `git diff --stat 97c3fb0..HEAD -- src/commands.ts src/move.ts src/json.ts src/output.ts src/index.ts src/contract.test.ts src/commands.test.ts skills/skilllib/SKILL.md README.md`
> If a listed file changed, compare the "Current state" excerpts with the live
> code. A mismatch in an excerpt is a STOP condition. Shifted line numbers
> alone are not. Changes from plan 005 are expected: `src/index.ts` has a
> `NO_LOCK` constant and a block that calls `acquireLock()`, `src/commands.ts`
> imports `./lock.js`, and `README.md` has a paragraph that starts with
> `Only one command at a time`.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: LOW-MED (one new command deletes a global skill; it goes to a backup)
- **Depends on**: plans/005-run-lock.md (soft: the new subcommands change files, and plan 005 makes every `global` command take the lock without more work here)
- **Category**: direction
- **Planned at**: commit `97c3fb0`, 2026-11-14

## Why this matters

The goal of skilllib is that an agent manages skills for each project and
globally. For projects the CLI is complete. For global skills it is not:

- An agent cannot delete a global skill. Only the terminal app can
  (`README.md`: "Deleting a global skill and pinning an older version are
  app-only").
- An agent cannot make a library skill global. `install --global` does it
  only for a skill that it installs from a source at the same time.
- `skilllib global`, `global keep` and `global unkeep` print text only, so an
  agent cannot read which skills the user keeps global on purpose.

This breaks product rule 1 of the repo: "Each capability must work as a CLI
command with `--json`. Do not add a feature that only the app has." After
this plan, `global`, `global keep`, `global unkeep`, `global add` and
`global remove` all work with `--json`.

## Current state

Words used in this repo:

- **Library**: `~/.skilllib/library`, the master copies. A library skill
  loads nowhere until it is added to a repo or made global.
- **Global skill**: a skill folder in a global folder that an agent reads in
  every repo (`~/.claude/skills`, `~/.agents/skills`, and others).
- **Kept global**: the user marked the skill as global on purpose
  (`keepGlobal` in `~/.skilllib/config.json`). skilllib then stops flagging
  it.
- **Backup**: what skilllib removes goes to a folder under `~/.skilllib`, and
  `skilllib restore <name>` puts it back. A removed global skill goes to
  `~/.skilllib/global-backup`.

Files:

- `src/commands.ts`: `globalCommand` (the `global` command) and `moveGlobal`.
- `src/move.ts` (86 lines): `moveGlobalSkills`, the logic of `global move`.
- `src/install.ts`: `installGlobal(name, { force })` copies a library skill
  into the global folders and marks it kept. `install --global` uses it.
- `src/library.ts`: `deleteGlobal`, `blindWithoutGlobal`, `blindSaid`,
  `strandedLinks`, `entryExists`, `projectsUsing`.
- `src/json.ts`: the public types of every `--json` output.
- `src/output.ts`: `json(output, data)` prints the one JSON line; its
  `JsonOutputs` type maps each output name to a public type.
- `src/index.ts`: `HELP` and `FLAGS_OF`.
- `src/contract.test.ts`: one table row for each `--json` command.

`globalCommand`, `src/commands.ts:995-1017`:

```ts
/** Your global skills, and which you keep global on purpose: skilllib global [keep|unkeep <name>...] */
export function globalCommand(args: Args) {
  const [action, ...names] = args.positional;
  // Global skills one of your agents loads (a folder none of them reads loads nothing).
  const yours = yourGlobals().filter((m) => m.harnesses.length);
  if (action === "move") return moveGlobal(args, names, yours);
  if (action === "keep" || action === "unkeep") {
    const unknown = names.filter((n) => !yours.some((m) => m.name === n));
    if (!names.length || unknown.length) {
      throw new Error(names.length ? `Not one of your global skills: ${unknown.join(", ")}` : `Usage: skilllib global ${action} <name>...`);
    }
    setKeepGlobal(names, action === "keep");
    success(action === "keep" ? `Keeping ${names.join(", ")} global on purpose` : `${names.join(", ")} will show up in cleanup again`);
  } else if (action) {
    throw new Error("Usage: skilllib global [keep|unkeep <name>...] | skilllib global move <name>... --to <repo>...");
  }
  const kept = keptGlobal();
  if (!yours.length) return info("None of your skills load globally.");
  for (const m of yours) info(`${kept.has(m.name) ? green("✓") : yellow("⚠")} ${m.name.padEnd(32)} ${dim(tildify(m.path))}`);
  // By name: a skill in two global folders is listed twice but is one skill to review.
  const unreviewed = new Set(yours.filter((m) => !kept.has(m.name)).map((m) => m.name)).size;
  if (unreviewed) info(dim(`\n${unreviewed} not reviewed. Keep one global on purpose: skilllib global keep <name>`));
}
```

`yourGlobals`, `src/commands.ts:203`:

```ts
/** Your own global skills (not vendors'), the ones skilllib can move. */
const yourGlobals = () => machineSkills().filter((m) => m.movable && !m.broken);
```

Each entry is a `SourcedSkill` (`src/sources.ts:22`). The fields this plan
uses: `name`, `path` (the folder), `harnesses` (the user's agents that load
it), `links` (other global entries that are links to it). One skill can have
two entries: a copy in `~/.claude/skills` and another in `~/.agents/skills`.

The top of `src/move.ts` and the end of `moveGlobalSkills`
(`src/move.ts:1-10` and `81-85`):

```ts
import { basename } from "node:path";
import { addRefusal, addSkill, blindSaid, blindWithoutGlobal, copiesDiffer, importSkill, strandedLinks, inTheWaySaid, trackBlocker, unloadGlobal, withoutForceHint, type Change } from "./library.js";
import { realPath } from "./paths.js";
import { treeHash } from "./skills.js";
import { knownProjects } from "./project.js";
import { harness } from "./harnesses.js";
import { recordOrigin, type SourcedSkill } from "./sources.js";

type GlobalSkill = Pick<SourcedSkill, "name" | "path" | "links" | "harnesses">;
```

```ts
    // Found before the copies go: a broken link isn't found as a skill afterwards.
    const left = strandedLinks(name, copies, [...roots, ...knownProjects()], label);
    const failed = copies.map((m) => unloadGlobal(m.path, m.links)).find((r) => !r.ok);
    return failed && !failed.ok ? { name, moved: false, reason: failed.reason, changes } : { name, moved: true, changes, ...(left.length ? { left } : {}) };
  });
}
```

The helpers in `src/library.ts` (signatures only):

```ts
// line 259. The agents in `roots` that would lose the skill when these global copies go. Empty: nobody loses it.
export function blindWithoutGlobal(name: string, copies: { path: string; harnesses: HarnessId[]; links?: string[] }[], roots: string[], …): Blind[]
// line 379. A sentence that says who would lose it, and what to do.
export function blindSaid(name: string, blind: Blind[], label: (root: string) => string = basename): string
// line 349. Links in repos that would point at nothing afterwards.
export function strandedLinks(name: string, copies: { path: string; links?: string[] }[], roots: string[], label: (root: string) => string = basename): string[]
// line 1336. Moves a global skill (and the links to it) to ~/.skilllib/global-backup. Does not need the skill in the library.
export function deleteGlobal(path: string, links: string[] = []): { ok: true; movedTo: string } | { ok: false; reason: string }
// Whether something is at this path, a link to nothing included.
export function entryExists(path: string): boolean
// line 1315. Repos that pin a skill.
export function projectsUsing(name: string): string[]
```

`installGlobal`, `src/install.ts:246-250` (signature and comment):

```ts
/**
 * Copies the library skill into the fewest global folders the enabled harnesses
 * read, and marks it kept. A copy already there with content the library has no
 * version of is left alone unless `force`.
 */
export function installGlobal(name: string, { force = false } = {}): { ok: true; dirs: string[] } | { ok: false; reason: string } {
```

Its failure reasons are: `not in the library`, `no agents chosen yet (skilllib
harnesses)`, `<path> is a file`, and `<name> is already global, with edits
that aren't in your library (pass --force to replace them)`.

**Why `global remove` must not call `deleteGlobal` alone.** The terminal app
checks first that no agent in a repo would lose the skill
(`src/tui/load.ts:437-462`, with `blindWithoutGlobal`). Example: a repo pins
the skill, but one of the user's agents there reads only the global copy.
`global move` makes the same check in `src/move.ts`. The new command must
make it too.

The type for `global move`, `src/json.ts:171-180`:

```ts
/** `skilllib global move <name>... --to <repo>... --json`: one entry per skill. */
export type GlobalMoveJson = {
  skill: string;
  /** Added to every repo and no longer global. When false, it still loads globally and `reason` says why. */
  moved: boolean;
  reason?: string;
  /** Links in a repo's packages now pointing at nothing (the repo's own copy serves them): remove them. */
  left?: string[];
  projects: { project: string; path: string; change: ChangeJson }[];
}[];
```

`src/output.ts`, inside `type JsonOutputs`:

```ts
  "global move": GlobalMoveJson;
```

`src/index.ts`, in `HELP`:

```
  skilllib global [keep|unkeep <name>...]  Your global skills; mark ones you keep global on purpose
  skilllib global move <name>... --to <repo>...
                                 Load global skills only in those repos (by path or project name)
```

```
  --json                         Machine-readable output (status list show projects outdated
                                 usage doctor apply add remove sync update import global move agent-skill install search check plugin)
```

`src/index.ts`, in `FLAGS_OF`:

```ts
  global: ["allow-tracked", "to"],
```

`skills/skilllib/SKILL.md`, line 11 (one long line; the part to change):

```
`link`, `tidy`, `global` (its listing, `keep` and `unkeep`), `restore`, `new`, `folders`, `harnesses`, `scan`, `search` (without `--json`) and `unhide` print messages only (read the exit code).
```

`skills/skilllib/SKILL.md`, line 44:

```
- `global keep <name>...`: the user wants it everywhere; skilllib stops flagging it.
```

`README.md`, in the section "Command line":

```
Most of what the app does also works as a command, for your agents, scripts and CI. A few actions have no command of their own yet. Deleting a library skill and updating or uninstalling a plugin run only through `skilllib apply`, when `doctor` reports them. Deleting a global skill and pinning an older version are app-only.
```

```
skilllib global [keep|unkeep]   your global skills; mark the ones you keep global on purpose
skilllib global move <name> --to <repo>   load a global skill only in those repos
```

```
It works with `status`, `list`, `show`, `projects`, `outdated`, `usage`, `doctor`, `apply`, `add`, `remove`, `sync`, `update`, `import`, `global move`, `agent-skill`, `install`, `search`, `check` and `plugin`.
```

Tests: `src/commands.test.ts` has a `beforeEach` that makes a library skill
`alpha` and a global skill `mine` in `~/.claude/skills` (lines 21-36), a
helper `cli(cwd, ...args)` that returns `{ code, out, err }`, and a
`describe("apply and global move, for agents", …)` block (line 196). The
harnesses there are `claude-code` and `codex`. That block has a helper
`web()` that makes a test repo (a folder with a `.git` folder) and returns
its path; each test calls `const repo = web();`.

Rules of the repo (`AGENTS.md`):

- When you add or change a command or a flag, update in the same change:
  `HELP` and `FLAGS_OF` in `src/index.ts`, `skills/skilllib/SKILL.md`, and
  the command block and the list of `--json` commands in `README.md`.
- With `--json`, stdout has exactly one line of JSON; messages go to stderr.
  A command that did not do all that was asked exits 1. A stopping error
  prints `{"error": "..."}` and exits 1.
- `src/json.ts` has the public types. You can add a field or a type. Do not
  remove or rename a field.
- What skilllib removes goes to a backup that `skilllib restore` puts back.
- `skills/skilllib/SKILL.md` loads into every agent session. Keep it short.
- TypeScript strict, ESM, local imports end in `.js`, no `any`, no
  `@ts-ignore`. Comments say why, in short sentences. Test names are full
  sentences.
- Do not edit `version` in `package.json`, `CHANGELOG.md` or
  `.release-please-manifest.json`.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Install | `pnpm install` | exit 0 |
| Type check | `pnpm type-check` | exit 0, no errors |
| Command tests | `bun test --timeout 20000 src/commands.test.ts` | `0 fail` |
| Contract tests | `bun test --timeout 20000 src/contract.test.ts` | `0 fail` |
| All tests (about 30 seconds) | `pnpm test` | `0 fail` |
| Word count of the agents' manual | `wc -w skills/skilllib/SKILL.md` | see step 6 |

## Scope

**In scope** (the only files you modify):

- `src/move.ts` (one new exported function and type)
- `src/commands.ts` (`globalCommand`, two new helper functions, imports)
- `src/json.ts` (three new types)
- `src/output.ts` (three lines in `JsonOutputs`, the type import)
- `src/index.ts` (`HELP` only)
- `src/commands.test.ts`, `src/contract.test.ts`
- `skills/skilllib/SKILL.md`, `README.md`

**Out of scope** (do NOT touch):

- `src/tui/*`. The app keeps its own delete action. It removes one copy for
  each row; the new command removes a skill by name, with all its copies.
- `src/library.ts`, `src/install.ts`, `src/sources.ts`: use what they export.
- `global move`: its behavior and its JSON stay exactly as they are.
- A command to delete a library skill, or to pin an older version. Those are
  other gaps (see `plans/README.md`, "Direction options").
- Broken global links. `doctor` already offers to remove them.

## Git workflow

- Work in a git worktree of your own:
  `git worktree add <folder> -b advisor/006-global-commands origin/main`. If
  `git status --short` shows changed files that you did not make, STOP.
- One commit:
  `feat: global add and global remove, and --json for the global listing`.
  This is a Conventional Commit; `feat:` makes a minor release.
- Do NOT push or open a PR unless the operator told you to.

## Steps

### Step 1: The public types

In `src/json.ts`, add directly after the `GlobalMoveJson` type:

```ts
/** `skilllib global [keep|unkeep <name>...] --json`: your global skills, one entry per copy, after any change. */
export type GlobalJson = {
  name: string;
  path: string;
  /** Your agents that load it in every repo. */
  agents: HarnessId[];
  /** Marked as global on purpose: skilllib doesn't flag it. */
  kept?: true;
}[];

/** `skilllib global add <name>... --json`: one entry per skill. */
export type GlobalAddJson = {
  skill: string;
  /** Loads in every repo now (also when it already did). When false, `reason` says why. */
  added: boolean;
  reason?: string;
  /** The global folders it is in: the real copy first, then its links. */
  dirs?: string[];
  /** Repos that already have it: it loads twice there, and doctor reports it. */
  alsoIn?: string[];
}[];

/** `skilllib global remove <name>... --json`: one entry per skill. */
export type GlobalRemoveJson = {
  skill: string;
  /** No longer global; `skilllib restore <name>` puts it back. When false, nothing was removed and `reason` says why. */
  removed: boolean;
  reason?: string;
  /** Links in a repo's packages now pointing at nothing (the repo's own copy serves them): remove them. */
  left?: string[];
}[];
```

In `src/output.ts`, add `GlobalJson`, `GlobalAddJson` and `GlobalRemoveJson`
to the type import from `./json.js`, and add three lines to `JsonOutputs`
directly after `"global move": GlobalMoveJson;`:

```ts
  global: GlobalJson;
  "global add": GlobalAddJson;
  "global remove": GlobalRemoveJson;
```

**Verify**: `pnpm type-check` → exit 0.

### Step 2: The remove logic in `src/move.ts`

1. In the import from `./library.js`, add `deleteGlobal` and `entryExists`.
2. Add at the end of the file:

```ts
/** What removing one global skill did. `left`: as in GlobalMove. */
export type GlobalRemoval = { name: string; removed: boolean; reason?: string; left?: string[] };

/**
 * Removes global skills by name, every copy of each (restorable from the backups). Like a move, never while an
 * agent in one of your repos would then lack a skill that repo holds: checked before anything goes.
 */
export function removeGlobalSkills(skills: GlobalSkill[], roots: string[] = knownProjects(), label: (root: string) => string = basename): GlobalRemoval[] {
  const byName = new Map<string, GlobalSkill[]>();
  for (const m of skills) byName.set(m.name, [...(byName.get(m.name) ?? []), m]);
  return [...byName].map(([name, copies]): GlobalRemoval => {
    const blind = blindWithoutGlobal(name, copies, roots);
    if (blind.length) return { name, removed: false, reason: `nothing removed: ${blindSaid(name, blind, label)}` };
    // Found before the copies go: a broken link isn't found as a skill afterwards.
    const left = strandedLinks(name, copies, roots, label);
    for (const m of copies) {
      // A copy that was a link through another one went with it.
      if (!entryExists(m.path)) continue;
      const r = deleteGlobal(m.path, m.links);
      if (!r.ok) return { name, removed: false, reason: r.reason };
    }
    return { name, removed: true, ...(left.length ? { left } : {}) };
  });
}
```

**Verify**: `pnpm type-check` → exit 0.

### Step 3: The subcommands in `src/commands.ts`

1. Imports:
   - from `./move.js`: add `removeGlobalSkills`.
   - from `./install.js`: add `installGlobal`.
   - from `./json.js` (the `import type` line): add `GlobalAddJson`,
     `GlobalJson`, `GlobalRemoveJson`.
   - `projectsUsing` is already imported from `./library.js`.

2. Replace the whole `globalCommand` function (shown in "Current state") with:

```ts
/** Your global skills: skilllib global [keep|unkeep|add|remove <name>...] | global move <name>... --to <repo>... */
export function globalCommand(args: Args) {
  const [action, ...names] = args.positional;
  // Global skills one of your agents loads (a folder none of them reads loads nothing).
  const yours = yourGlobals().filter((m) => m.harnesses.length);
  if (action === "move") return moveGlobal(args, names, yours);
  if (action === "add") return addGlobal(args, names);
  if (action === "remove" || action === "rm") return removeGlobal(args, names, yours);
  if (action === "keep" || action === "unkeep") {
    const unknown = names.filter((n) => !yours.some((m) => m.name === n));
    if (!names.length || unknown.length) {
      throw new Error(names.length ? `Not one of your global skills: ${unknown.join(", ")}` : `Usage: skilllib global ${action} <name>...`);
    }
    setKeepGlobal(names, action === "keep");
    success(action === "keep" ? `Keeping ${names.join(", ")} global on purpose` : `${names.join(", ")} will show up in cleanup again`);
  } else if (action) {
    throw new Error("Usage: skilllib global [keep|unkeep|add|remove <name>...] | skilllib global move <name>... --to <repo>...");
  }
  const kept = keptGlobal();
  if (args.json) return json("global", yours.map((m): GlobalJson[number] => ({ name: m.name, path: m.path, agents: m.harnesses, ...(kept.has(m.name) ? { kept: true as const } : {}) })));
  if (!yours.length) return info("None of your skills load globally.");
  for (const m of yours) info(`${kept.has(m.name) ? green("✓") : yellow("⚠")} ${m.name.padEnd(32)} ${dim(tildify(m.path))}`);
  // By name: a skill in two global folders is listed twice but is one skill to review.
  const unreviewed = new Set(yours.filter((m) => !kept.has(m.name)).map((m) => m.name)).size;
  if (unreviewed) info(dim(`\n${unreviewed} not reviewed. Keep one global on purpose: skilllib global keep <name>`));
}

/** skilllib global add <name>...: library skills load in every repo from now on (and are kept global on purpose). */
function addGlobal(args: Args, names: string[]) {
  if (!names.length) throw new Error("Usage: skilllib global add <name>...");
  const results = names.map((name): GlobalAddJson[number] => {
    // Never forced: replacing a global copy that has edits would lose them (nothing backs that copy up).
    const r = installGlobal(name);
    // installGlobal's hint is install's flag; here, say what to do instead.
    if (!r.ok) return { skill: name, added: false, reason: r.reason.replace(/ \(pass --force[^)]*\)$/, `: save them first (skilllib import <its folder> --force), or remove that copy (skilllib global remove ${name})`) };
    // A repo that has it too loads it twice: said, so the user can remove the repo's copy.
    const alsoIn = projectsUsing(name);
    return { skill: name, added: true, dirs: r.dirs, ...(alsoIn.length ? { alsoIn } : {}) };
  });
  if (results.some((r) => !r.added)) process.exitCode = 1;
  if (args.json) return json("global add", results);
  for (const r of results) {
    if (!r.added) error(`${r.skill}: ${r.reason}`);
    else {
      success(`${r.skill} now loads in every repo (${r.dirs!.map((d) => tildify(d)).join(", ")})`);
      if (r.alsoIn) warn(`${r.skill} is also in ${r.alsoIn.map((p) => basename(p)).join(", ")}: it loads twice there (skilllib doctor says how to fix it)`);
    }
  }
}

/** skilllib global remove <name>...: global skills stop loading everywhere; `skilllib restore` puts one back. */
function removeGlobal(args: Args, names: string[], yours: ReturnType<typeof machineSkills>) {
  if (!names.length) throw new Error("Usage: skilllib global remove <name>...");
  const unknown = names.filter((n) => !yours.some((m) => m.name === n));
  if (unknown.length) throw new Error(`Not one of your global skills: ${unknown.join(", ")} (see skilllib global)`);
  const results = removeGlobalSkills(
    yours.filter((m) => names.includes(m.name)),
    [...new Set([...visibleProjects(), ...knownProjects()])],
  );
  if (results.some((r) => !r.removed)) process.exitCode = 1;
  if (args.json) {
    return json(
      "global remove",
      results.map(({ name, removed, reason, left }): GlobalRemoveJson[number] => ({ skill: name, removed, ...(reason ? { reason } : {}), ...(left ? { left } : {}) })),
    );
  }
  for (const r of results) {
    if (r.removed) success(`${r.name} no longer loads globally (skilllib restore ${r.name} puts it back)`);
    else error(`${r.name}: ${r.reason}`);
    if (r.left) warn(`${r.name}: ${r.left.join(", ")} now point${r.left.length === 1 ? "s" : ""} at nothing (the repo's own copy serves that package): remove ${r.left.length === 1 ? "it" : "them"}`);
  }
}
```

   Notes for you:
   - `knownProjects` and `visibleProjects` are already imported in this file.
   - With `--json`, `success`, `warn` and `info` already print to stderr
     (`src/output.ts`), so `global keep --json` prints its message on stderr
     and the listing on stdout.
   - `moveGlobal` (below `globalCommand`) stays as it is.

**Verify**: `pnpm type-check` → exit 0.

### Step 4: `HELP` in `src/index.ts`

1. In `HELP`, replace the line

```
  skilllib global [keep|unkeep <name>...]  Your global skills; mark ones you keep global on purpose
```

   with

```
  skilllib global [keep|unkeep <name>...]  Your global skills; mark ones you keep global on purpose
  skilllib global add <name>...  Load library skills in every repo
  skilllib global remove <name>...  Stop loading global skills everywhere (skilllib restore puts one back)
```

2. In the `--json` line of `HELP`, replace `import global move agent-skill`
   with `import global agent-skill`. (`global` now covers every `global`
   subcommand.)
3. Do not change `FLAGS_OF`. `global add` takes no `--force` on purpose: see
   "Why `global add` has no `--force`" below.

**Why `global add` has no `--force`.** `installGlobal(name, { force: true })`
replaces a global copy whose edits the library does not have, and
`copySkill` (`src/skills.ts:72`) deletes the old copy with no backup. That
would break the rule "Do not lose user data". So `global add` never forces.
When such a copy is in the way, the result is `added: false` and the reason
says how to save the edits or remove the copy.

**Verify**: `pnpm type-check` → exit 0, and
`pnpm dev help | grep -c "skilllib global"` → `4`.

### Step 5: Tests

**5a. `src/contract.test.ts`**: add these rows to the `rows` table, directly
after the row named `"install from a folder"`:

```ts
  () => ({ name: "global", args: ["global"], code: 0 }),
  () => ({ name: "global add", args: ["global", "add", "alpha"], code: 0 }),
  () => ({ name: "global add of a skill the library doesn't have", args: ["global", "add", "nope"], code: 1 }),
  () => ({ name: "global keep", before: [["global", "add", "alpha"]], args: ["global", "keep", "alpha"], code: 0 }),
  () => ({ name: "global remove", before: [["global", "add", "alpha"]], args: ["global", "remove", "alpha"], code: 0 }),
  () => ({ name: "global remove of a skill that isn't global", args: ["global", "remove", "nope"], code: 1, error: true }),
```

**5b. `src/commands.test.ts`**: add these tests inside the
`describe("apply and global move, for agents", …)` block, at its end. They
use the global skill `mine` (in `~/.claude/skills`) and the library skill
`alpha` from the file's `beforeEach`. Check that `existsSync`, `lstatSync`
and `readFileSync` are in the `node:fs` import (they are at commit
`97c3fb0`).

```ts
  test("global --json lists your global skills, and keep marks one", () => {
    expect(JSON.parse(cli(tmp, "global", "--json").out)).toEqual([{ name: "mine", path: join(tmp, ".claude", "skills", "mine"), agents: ["claude-code"] }]);
    const kept = JSON.parse(cli(tmp, "global", "keep", "mine", "--json").out);
    expect(kept).toEqual([{ name: "mine", path: join(tmp, ".claude", "skills", "mine"), agents: ["claude-code"], kept: true }]);
  });

  test("global add makes a library skill load in every repo for every agent, and keeps it on purpose", () => {
    const r = cli(tmp, "global", "add", "alpha", "--json");
    expect(r.code).toBe(0);
    const [added] = JSON.parse(r.out);
    expect(added).toMatchObject({ skill: "alpha", added: true });
    // Claude Code reads ~/.claude/skills, Codex ~/.agents/skills: one real copy and one link.
    expect(added.dirs).toEqual([join(tmp, ".claude", "skills", "alpha"), join(tmp, ".agents", "skills", "alpha")]);
    expect(lstatSync(join(tmp, ".agents", "skills", "alpha")).isSymbolicLink()).toBe(true);
    expect(readConfig().keepGlobal).toContain("alpha");
  });

  test("global add names the repos that already have the skill", () => {
    const repo = web();
    expect(cli(repo, "add", "alpha").code).toBe(0);
    const [added] = JSON.parse(cli(tmp, "global", "add", "alpha", "--json").out);
    expect(added.alsoIn).toEqual([repo]);
  });

  test("global add of a skill the library doesn't have changes nothing and exits 1", () => {
    const r = cli(tmp, "global", "add", "nope", "--json");
    expect(r.code).toBe(1);
    expect(JSON.parse(r.out)).toEqual([{ skill: "nope", added: false, reason: "not in the library" }]);
  });

  test("global remove takes a global skill out everywhere, and restore puts it back", () => {
    const r = cli(tmp, "global", "remove", "mine", "--json");
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toEqual([{ skill: "mine", removed: true }]);
    expect(existsSync(join(tmp, ".claude", "skills", "mine"))).toBe(false);
    expect(cli(tmp, "restore", "mine").code).toBe(0);
    expect(readFileSync(join(tmp, ".claude", "skills", "mine", "SKILL.md"), "utf-8")).toContain("body");
  });

  test("global remove takes every copy of a skill, the link for another agent included", () => {
    expect(cli(tmp, "global", "add", "alpha").code).toBe(0);
    expect(JSON.parse(cli(tmp, "global", "remove", "alpha", "--json").out)).toEqual([{ skill: "alpha", removed: true }]);
    expect(existsSync(join(tmp, ".claude", "skills", "alpha"))).toBe(false);
    // lstat: a link left pointing at nothing would still be an entry.
    expect(() => lstatSync(join(tmp, ".agents", "skills", "alpha"))).toThrow();
    expect(readConfig().keepGlobal ?? []).not.toContain("alpha");
  });

  test("global remove refuses a name that isn't one of your global skills", () => {
    const r = cli(tmp, "global", "remove", "nope", "--json");
    expect(r.code).toBe(1);
    expect(JSON.parse(r.out).error).toContain("Not one of your global skills: nope");
  });
```

**Verify**: `bun test --timeout 20000 src/commands.test.ts src/contract.test.ts`
→ `0 fail`. If a test of 5b fails, use these rules and no others:

1. The test `global add names the repos…` fails because `alsoIn` holds the
   repo's path in another spelling (a real path) → compare with
   `realpathSync(repo)`, and say so in your report.
2. An `agents` list or a `dirs` list has the same entries in another order →
   correct the expected value in the test to what the command prints, and say
   so in your report.
3. Any other failure → STOP conditions.

### Step 6: The agents' manual and the README

**6a. `skills/skilllib/SKILL.md`**. First run `wc -w skills/skilllib/SKILL.md`
and note the number (it was 1617 at commit `97c3fb0`).

1. In line 11, replace

```
`link`, `tidy`, `global` (its listing, `keep` and `unkeep`), `restore`,
```

   with

```
`link`, `tidy`, `restore`,
```

2. Replace line 44

```
- `global keep <name>...`: the user wants it everywhere; skilllib stops flagging it.
```

   with

```
- `global keep <name>...`: the user wants it everywhere; skilllib stops flagging it. `global --json` lists them: `[{name, path, agents, kept}]`.
- `global add <name>...`: a library skill loads in every repo (and is kept). Prints `[{skill, added, reason, dirs, alsoIn}]`; repos in `alsoIn` now load it twice.
- `global remove <name>...`: deletes a global skill (`skilllib restore <name>` puts it back). Prints `[{skill, removed, reason}]`; `removed: false` means an agent in a repo would lose it, and `reason` says who.
```

**Verify**: `wc -w skills/skilllib/SKILL.md` → at most 65 words more than the
number you noted. `grep -c "global add" skills/skilllib/SKILL.md` → `1`.

**6b. `README.md`**, section "Command line":

1. Replace the sentence
   `Deleting a global skill and pinning an older version are app-only.` with
   `Pinning an older version is app-only.`
2. In the command block, replace the line

```
skilllib global [keep|unkeep]   your global skills; mark the ones you keep global on purpose
```

   with

```
skilllib global [keep|unkeep]   your global skills; mark the ones you keep global on purpose
skilllib global add <name>      load a library skill in every repo
skilllib global remove <name>   stop loading a global skill everywhere (restore puts it back)
```

3. In the sentence that lists the `--json` commands, replace `` `global move` ``
   with `` `global` (the listing, `keep`, `unkeep`, `add`, `remove` and `move`) ``.
4. In the section "Global skills", find the bullet
   `- **Delete it**: it goes to Settings › Backups.` and replace it with
   `` - **Delete it**: it goes to Settings › Backups (also `skilllib global remove <name>`). ``
5. In the same section, directly after the three bullets (the last one is
   the "Delete it" bullet), add this paragraph:

```
To load one of your library skills in every repo: `skilllib global add <name>`. It goes into the fewest global folders your agents read, and is marked as global on purpose.
```

**Verify**: `grep -c "app-only" README.md` → `1`.
`grep -c "skilllib global add" README.md` → `2`.
`grep -c "skilllib global remove" README.md` → `2`.

### Step 7: Full check

**Verify**: `pnpm type-check && pnpm test` → exit 0, `0 fail`.
`pnpm build` → exit 0.

## Test plan

- `src/contract.test.ts`: six new rows prove one JSON line and the right exit
  code for each new output.
- `src/commands.test.ts`: seven new tests. They cover the listing and `keep`,
  `add` for two agents, `alsoIn`, `add` of an unknown skill, `remove` with
  `restore`, `remove` of a copy plus its link, and `remove` of an unknown
  name.
- Not tested here: `global remove` refused because an agent in a repo would
  lose the skill. `blindWithoutGlobal` has its own tests
  (`src/health.test.ts`, `src/tui/load.test.ts`), and the setup needs a repo
  with a link out of the repo. If you can build that case from the test
  `"Claude Code in other only sees the global copy"` in
  `src/tui/load.test.ts` (near line 819) in under 20 lines, add it; if not,
  say so in your report.
- Pattern: the `global move` tests in the same `describe` block.

## Done criteria

- [ ] `pnpm type-check` exits 0
- [ ] `pnpm test` exits 0 with `0 fail`; the seven new tests and six new rows pass
- [ ] `pnpm build` exits 0
- [ ] `grep -c "GlobalAddJson\|GlobalRemoveJson\|GlobalJson" src/json.ts` → `3`
- [ ] `grep -c "deleteGlobal" src/commands.ts` → `0` (the command goes through `removeGlobalSkills`)
- [ ] `git diff --stat origin/main -- src/tui` → empty
- [ ] `git status --short` lists only the nine in-scope files (and `plans/`)
- [ ] `plans/README.md` status row updated

## STOP conditions

Stop and report if:

- The excerpts in "Current state" do not match the live code.
- `global remove mine` in the tests is refused with a reason that names an
  agent ("only sees the global copy"). Then a test repo holds `mine`, and the
  safety check works as designed: report the test, do not weaken the check.
- `global add alpha` writes to a folder other than `~/.claude/skills` and
  `~/.agents/skills` in the tests (harnesses `claude-code` and `codex`).
- A test of `global move` or of the app (`src/tui/*.test.ts`) fails.
- You need to change `src/library.ts`, `src/install.ts` or `src/tui/*` to
  make a step work.

## Maintenance notes

- `GlobalJson`, `GlobalAddJson` and `GlobalRemoveJson` are public types now.
  Fields can be added, not removed or renamed.
- The app's delete action (`src/tui/load.ts:437`) and `removeGlobalSkills`
  both guard with `blindWithoutGlobal`, but they are two pieces of code: the
  app removes one copy for each row, the command removes all copies of a
  name. A later refactor can make the app call `removeGlobalSkills` for its
  "Delete all" group action.
- **Found while planning, not fixed here:** `skilllib install <source>
  --global --force` replaces a global copy that has edits the library does
  not have, and nothing backs that copy up (`installGlobal` in
  `src/install.ts`, `copySkill` in `src/skills.ts:72`). A fix is to `stash`
  the old copy in `global-backup` before the copy. Then `global add` can take
  `--force` too.
- `global add` marks the skill as kept, as `install --global` does. A user who
  adds a skill globally and then moves it to repos uses `global move`.
- A skill from `npx skills` that `global remove` deletes stays in that tool's
  lock file (`~/.agents/.skill-lock.json`). `npx skills update` can put it
  back. The README lists this gap for `global move` too.
- Plan 007 adds `--json` to `link`, `tidy`, `restore` and `harnesses`. It
  edits the same line 11 of `skills/skilllib/SKILL.md` after this plan.
- Reviewer: check that `global remove` cannot delete a vendor skill or the
  `skilllib` skill itself (`yourGlobals` filters on `movable`), and that
  every removed copy is listed by `skilllib restore`.
