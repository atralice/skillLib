# Plan 005: Two skilllib runs at the same time cannot lose a pin

> **Executor instructions**: Follow this plan step by step. Run every
> verification command and confirm the expected result before you go to the
> next step. If a "STOP condition" occurs, stop and report. Do not improvise.
> When done, update the status row for this plan in `plans/README.md`, unless
> a reviewer dispatched you and told you they maintain the index.
>
> **Drift check (run first)**: `git diff --stat 97c3fb0..HEAD -- src/index.ts src/commands.ts src/paths.ts src/commands.test.ts README.md`
> and `ls src/lock.ts src/lock.test.ts` (expected: both missing).
> If a listed file changed, compare the "Current state" excerpts with the live
> code. A mismatch in an excerpt is a STOP condition. Shifted line numbers
> alone are not.

## Status

- **Priority**: P1
- **Effort**: M
- **Risk**: MED (it runs at the start of every command that changes something)
- **Depends on**: none. Do it before plans 006 and 007: they add commands, and this plan decides which commands take the lock.
- **Category**: bug
- **Planned at**: commit `97c3fb0`, 2026-11-14

## Decisions for the maintainer (the plan uses the recommended answer)

The audit of 2026-11-11 did not plan this, because the design is the
maintainer's decision. This plan makes these choices. Change them before you
dispatch the plan if you disagree.

| Decision | This plan | Alternative |
|---|---|---|
| Scope of the lock | One lock for the machine, in `~/.skilllib/.lock` | One lock for each repo. Rejected: two worktrees of one repo share one personal pins file, and the library and backups are shared by all repos |
| Which commands take it | All commands, except a named read-only list | Only named write commands. Rejected: a new command would be unsafe until someone remembers to add it |
| Wait time | 30 seconds, then an error and exit 1 | Continue without the lock. Rejected: that loses data silently |
| `status` and `list` | No lock | Lock them too. Rejected: every agent session runs them at its start |
| The terminal app | No lock (out of scope) | Lock each action in the app. Deferred: see Maintenance notes |

## Why this matters

Agents are the main user of skilllib, and more than one agent can run at the
same time: several agents in one terminal multiplexer, or one agent in each
git worktree. Each command reads the pins file, changes it in memory and
writes it back. Two commands at the same moment both read the old file, and
the second write deletes the first command's pin.

This was reproduced on commit `97c3fb0` (2026-11-14): two `skilllib add`
commands for two different skills, started together in one repo. In 15 of 15
rounds, both skill folders were installed and only one pin was recorded. The
same two commands one after the other recorded both pins (3 of 3 rounds). The
skill without a pin then shows as an untracked copy, and `sync` on another
machine does not install it.

Other files have the same read-change-write pattern (the backup index, the
config, the origins). Those were not reproduced. One lock covers them all.

After this plan, a command that changes something waits for the other run to
finish. If the wait is longer than 30 seconds, the command fails with a clear
error and changes nothing.

## Current state

- `src/index.ts` (222 lines): the entry point. `main()` finds the command,
  checks its flags, then dispatches in a `switch`. `FLAGS_OF` lists every
  command.
- `src/commands.ts`: the commands. `install` downloads first, then changes the
  library and the repo through `installFound`.
- `src/paths.ts`: `skilllibHome()` returns skilllib's state folder
  (`~/.skilllib`, or `$SKILLLIB_HOME`). `writeState` writes one JSON file
  through a temp file and a rename. That makes one write whole. It does not
  stop a second run from writing an older copy of the data.
- `src/project.ts`: `readManifest(root)` and `writeManifest(root, manifest)`
  read and write a repo's pins (the repo's `skilllib.json` and the personal
  pins file in `~/.skilllib/pins/`). The lost pin happens between these two.
- `src/install.ts:23`: `const DOWNLOAD_TIMEOUT_MS = 120_000;`. A download can
  take up to two minutes. This is why `install` must not hold the lock while
  it downloads.

`main()` in `src/index.ts:113-132` (the part before the `switch`):

```ts
async function main() {
  const argv = process.argv.slice(2);
  // Before parsing, so a bad flag is reported as JSON too.
  setJsonMode(argv.includes("--json"));
  // Flags may come first (`skilllib --json status`): the command is the first word after them.
  let at = 0;
  while (argv[at]?.startsWith("--") && !["--version", "--help"].includes(argv[at]!)) at += commands.VALUE_FLAGS.includes(argv[at]!) ? 2 : 1;
  const command = argv[at];
  const rest = [...argv.slice(0, at), ...argv.slice(at + 1)];
  const args = commands.parseArgs(rest);
  // A flag a command doesn't use is an error, not a no-op: `add --dry-run` must not quietly add.
  const takes = FLAGS_OF[command ?? ""];
  const flagOf = (a: string) => a.slice(2).split("=")[0]!; // --days 30 or --days=30
  const wrong = takes ? rest.filter((a) => a.startsWith("--") && flagOf(a) !== "json" && !takes.includes(flagOf(a))) : [];
  if (wrong.length) throw new Error(`skilllib${command ? ` ${command}` : ""} doesn't take ${wrong.join(", ")}`);
  // Nor is a stray word: `status app2` must not quietly show the repo you're in.
  if (NO_ARGS.has(command ?? "") && args.positional.length) throw new Error(`skilllib${command ? ` ${command}` : ""} doesn't take ${args.positional.join(" ")}`);
  // After an upgrade, an installed skilllib skill should describe the CLI that's now installed.
  if (!["--version", "-v", "version", "help", "--help", "-h"].includes(command ?? "")) refreshAgentSkill();
  switch (command) {
```

The end of the file, `src/index.ts:214-222`. An error becomes one JSON line
and exit code 1:

```ts
main().catch((err: unknown) => {
  const message = err instanceof Error ? err.message : String(err);
  // With --json, stdout still carries one JSON document: the error.
  if (isJsonMode()) json("error", { error: message });
  error(message);
  if (process.env.DEBUG && err instanceof Error) console.error(err.stack);
  process.exit(1);
});
```

The call in `install` that changes state, `src/commands.ts` (inside
`export async function install`, after the download):

```ts
      const installed = installFound(resolved.dirs, "owner" in spec ? `${spec.owner}/${spec.repo}` : resolved.source, {
        force: args.force,
        global: args.global,
        allowTracked: args.allowTracked,
      });
      results.push(...installed);
```

`installFound` (`src/install.ts`) is synchronous.

A test that must keep passing, `src/commands.test.ts:741`:
`"add --json in a sandbox that can't write ~/.skilllib still prints one
result and exits 0"`. It makes `~/.skilllib` read-only and expects `add` to
work. So a run that cannot create the lock must continue without it.

Read commands also write small things (`status` remembers the repo in
`~/.skilllib/projects.json`, and records a new library version in
`~/.skilllib/store`). They stay without the lock on purpose: a lost entry in
`projects.json` comes back on the next run, and the version store already
handles two runs (a copy under a temp name, then a rename).

The test setup to copy, from `src/contract.test.ts:1-48`:

```ts
import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setHarnesses } from "./config.js";
import { importSkill } from "./library.js";

let tmp: string;
let repo: string;
const realHome = process.env.HOME;
// Node reads the home folder from USERPROFILE on Windows, HOME elsewhere.
const realProfile = process.env.USERPROFILE;

/** Runs the CLI from source in `cwd` (not a terminal, so bare `skilllib` is the piped overview). */
function cli(cwd: string, ...args: string[]) {
  const r = spawnSync(process.execPath, [join(import.meta.dir, "index.ts"), ...args], { cwd, env: { ...process.env }, encoding: "utf-8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "skilllib-contract-")));
  process.env.HOME = tmp;
  process.env.USERPROFILE = tmp;
  process.env.SKILLLIB_HOME = join(tmp, ".skilllib");
  process.env.CLAUDE_CONFIG_DIR = join(tmp, ".claude");
  delete process.env.CODEX_HOME;
  setHarnesses(["claude-code", "codex"]);
  mkdirSync(join(tmp, "src", "alpha"), { recursive: true });
  writeFileSync(join(tmp, "src", "alpha", "SKILL.md"), "---\ndescription: d\n---\nbody\n");
  importSkill(join(tmp, "src", "alpha"));
  repo = join(tmp, "code", "web");
  mkdirSync(join(repo, ".git"), { recursive: true });
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  process.env.HOME = realHome;
  if (realProfile === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = realProfile;
  delete process.env.CLAUDE_CONFIG_DIR;
});
```

The test repo has a `.git` folder but is not a real git repo. There, `add`
writes the pin to `<repo>/skilllib.json`. The lost pin was reproduced in this
kind of repo too (6 of 6 rounds).

Rules of the repo (`AGENTS.md`):

- TypeScript, strict, ESM. Imports of local files end in `.js`. No `any`, no
  `@ts-ignore`.
- Comments say why, in short sentences.
- With `--json`, stdout has exactly one line of JSON. A stopping error prints
  `{"error": "..."}` and exits 1.
- Each test file sets `HOME`, `SKILLLIB_HOME` and `CLAUDE_CONFIG_DIR` to a
  temp folder in `beforeEach`. A test name is a full sentence.
- CI runs on Linux, macOS and Windows.
- Do not edit `version` in `package.json`, `CHANGELOG.md` or
  `.release-please-manifest.json`.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Install | `pnpm install` | exit 0 |
| Type check | `pnpm type-check` | exit 0, no errors |
| The new tests | `bun test --timeout 20000 src/lock.test.ts` | `0 fail` |
| Command tests | `bun test --timeout 20000 src/commands.test.ts` | `0 fail` |
| All tests (about 30 seconds) | `pnpm test` | `0 fail` |

## Scope

**In scope** (the only files you modify):

- `src/lock.ts` (create)
- `src/lock.test.ts` (create)
- `src/index.ts`
- `src/commands.ts` (only the `installFound` call in `install`, and one import)
- `README.md` (two small additions)

**Out of scope** (do NOT touch):

- `src/tui/*`. The terminal app does not take the lock in this plan.
- `src/project.ts`, `src/library.ts`, `src/paths.ts`, `src/versions.ts`: the
  read and write functions stay as they are. The lock goes around the whole
  command, not around each file.
- `skills/skilllib/SKILL.md`: the error message says what to do. That file
  loads into every agent session and must stay short.
- Any change to what a command prints when no other run is active.

## Git workflow

- Work in a git worktree of your own:
  `git worktree add <folder> -b advisor/005-run-lock origin/main`. If
  `git status --short` shows changed files that you did not make, STOP.
- Two commits: the failing test is not committed alone. Commit 1 (steps 1 to
  4): `fix: two skilllib runs at the same time no longer lose a pin`. Commit 2
  (step 5): `docs: the README says commands wait for another skilllib run`.
- Messages are Conventional Commits, as in `git log`
  (`fix: help and docs match the code, pinned release job, AGENTS.md`).
- Do NOT push or open a PR unless the operator told you to.

## Steps

### Step 1: Write the tests, and see the first one fail

Create `src/lock.test.ts`. Copy the imports, `cli`, `beforeEach` and
`afterEach` from "Current state" above. Change the temp folder prefix to
`"skilllib-lock-"`. Add `spawn` to the `node:child_process` import, and
`existsSync`, `readFileSync` to the `node:fs` import. In `beforeEach`, after
the `importSkill(...)` line, add a second library skill:

```ts
  mkdirSync(join(tmp, "src", "beta"), { recursive: true });
  writeFileSync(join(tmp, "src", "beta", "SKILL.md"), "---\ndescription: d\n---\nother body\n");
  importSkill(join(tmp, "src", "beta"));
```

Then add these helpers and tests:

```ts
/** Starts the CLI and does not wait: for two runs at the same moment. */
function start(cwd: string, env: Record<string, string>, ...args: string[]): Promise<number | null> {
  return new Promise((done) => {
    const child = spawn(process.execPath, [join(import.meta.dir, "index.ts"), ...args], { cwd, env: { ...process.env, ...env }, stdio: "ignore" });
    child.on("close", (code) => done(code));
  });
}

function cliWith(env: Record<string, string>, cwd: string, ...args: string[]) {
  const r = spawnSync(process.execPath, [join(import.meta.dir, "index.ts"), ...args], { cwd, env: { ...process.env, ...env }, encoding: "utf-8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

const lockDir = () => join(tmp, ".skilllib", ".lock");

/** Leaves a lock as a run with this pid would hold it. */
function holdLock(pid: number) {
  mkdirSync(lockDir(), { recursive: true });
  writeFileSync(join(lockDir(), "pid"), String(pid));
}

describe("two skilllib runs at the same time", () => {
  test("two adds in one repo at the same moment both keep their pin", async () => {
    for (let round = 0; round < 4; round++) {
      rmSync(join(repo, "skilllib.json"), { force: true });
      rmSync(join(repo, ".claude"), { recursive: true, force: true });
      rmSync(join(repo, ".agents"), { recursive: true, force: true });
      const codes = await Promise.all([start(repo, {}, "add", "alpha", "--json"), start(repo, {}, "add", "beta", "--json")]);
      expect([round, codes]).toEqual([round, [0, 0]]);
      const pins = Object.keys(JSON.parse(readFileSync(join(repo, "skilllib.json"), "utf-8")).skills);
      expect([round, pins]).toEqual([round, ["alpha", "beta"]]);
    }
  });

  test("a command that changes something stops with an error when another run holds the lock too long", () => {
    // This test's own process is alive, so the lock is not left over.
    holdLock(process.pid);
    const r = cliWith({ SKILLLIB_LOCK_WAIT_MS: "300" }, repo, "add", "alpha", "--json");
    expect(r.code).toBe(1);
    expect(r.out.trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(r.out).error).toContain("Another skilllib run");
    expect(existsSync(join(repo, "skilllib.json"))).toBe(false);
    // The other run's lock is still its own.
    expect(readFileSync(join(lockDir(), "pid"), "utf-8")).toBe(String(process.pid));
  });

  test("commands that only read do not wait for the lock", () => {
    holdLock(process.pid);
    for (const args of [["status", "--json"], ["list", "--json"], ["global"], ["restore"], ["harnesses"], ["doctor", "--json"], ["tidy", "--dry-run"]])
      expect([args, cliWith({ SKILLLIB_LOCK_WAIT_MS: "300" }, repo, ...args).code]).toEqual([args, 0]);
  });

  test("a lock left by a run that died is taken over", () => {
    // A process that has ended: its pid is not alive.
    const dead = spawnSync(process.execPath, ["-e", ""]).pid;
    holdLock(dead);
    const r = cliWith({ SKILLLIB_LOCK_WAIT_MS: "300" }, repo, "add", "alpha", "--json");
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)[0]).toMatchObject({ name: "alpha", action: "installed" });
    expect(existsSync(lockDir())).toBe(false);
  });

  test("a command releases the lock when it ends, also when it fails", () => {
    expect(cli(repo, "add", "alpha", "--json").code).toBe(0);
    expect(existsSync(lockDir())).toBe(false);
    expect(cli(repo, "add", "nope", "--json").code).toBe(1);
    expect(existsSync(lockDir())).toBe(false);
  });
});
```

**Verify**: `bun test --timeout 20000 src/lock.test.ts` → the first test
("two adds in one repo…") **fails**: the pins are `["alpha"]` or `["beta"]`
in at least one round. This is the bug. The second and fourth tests also fail
now. If the first test passes, run it two more times. If it passes three
times, see STOP conditions.

### Step 2: Create `src/lock.ts`

```ts
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { skilllibHome } from "./paths.js";

/*
 * One lock for the machine: a command that changes skills, pins or skilllib's own files holds it, so two runs
 * (two agents, two worktrees) never read the same file, change it, and write over each other.
 * A folder is the lock, because making a folder either works or fails: there is no half.
 */

/** How long a run waits for another to end. SKILLLIB_LOCK_WAIT_MS changes it (tests). */
const waitMs = () => Number(process.env.SKILLLIB_LOCK_WAIT_MS) || 30_000;
/** A lock this old is left over, whatever its pid says: a pid can be given to a new process. */
const STALE_MS = 10 * 60_000;
const POLL_MS = 50;

const lockDir = () => join(skilllibHome(), ".lock");
const pidFile = () => join(lockDir(), "pid");

/** Waits without spinning: the commands are synchronous, so the wait is too. */
function sleep(ms: number) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** The pid of the run that holds the lock, or null when there is none to read. */
function holder(): number | null {
  try {
    const pid = Number(readFileSync(pidFile(), "utf-8"));
    return Number.isInteger(pid) && pid > 0 ? pid : null;
  } catch {
    return null;
  }
}

function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    // EPERM: the process is there, and is another user's.
    return (err as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Whether the lock is one a run left when it died. */
function leftOver(): boolean {
  const made = statSync(lockDir(), { throwIfNoEntry: false })?.mtimeMs;
  if (made === undefined) return false; // released meanwhile: the next try takes it
  const age = Date.now() - made;
  if (age > STALE_MS) return true;
  const pid = holder();
  // No pid yet: the other run is between making the folder and writing its pid. Give it a second.
  return pid === null ? age > 1000 : !alive(pid);
}

let held = false;

/** Gives the lock back. Safe to call twice, and when this run never held it. */
export function releaseLock() {
  if (!held) return;
  held = false;
  // Only our own: after a very long run, another may have taken it over.
  if (holder() === process.pid) rmSync(lockDir(), { recursive: true, force: true });
}

/**
 * Takes the lock, or waits for the run that has it. Throws when the wait is too long: the command then changes
 * nothing. A skilllib folder that can't be written (an agent's sandbox) gives no lock, and the run goes on:
 * it can't change that folder either.
 */
export function acquireLock() {
  if (held) return;
  const until = Date.now() + waitMs();
  for (;;) {
    try {
      mkdirSync(skilllibHome(), { recursive: true });
      mkdirSync(lockDir());
      writeFileSync(pidFile(), String(process.pid));
      held = true;
      return;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") return;
    }
    if (leftOver()) {
      rmSync(lockDir(), { recursive: true, force: true });
      continue;
    }
    if (Date.now() >= until) {
      const pid = holder();
      throw new Error(`Another skilllib run${pid ? ` (pid ${pid})` : ""} is changing your skills. Run this again in a moment.`);
    }
    sleep(POLL_MS);
  }
}
```

**Verify**: `pnpm type-check` → exit 0.

### Step 3: Take the lock in `src/index.ts`

1. Add an import below the existing imports:

```ts
import { acquireLock, releaseLock } from "./lock.js";
```

2. Add this constant directly after the `NO_ARGS` line:

```ts
/**
 * Commands that change nothing a second run could lose: they don't take the lock. Every other command does, so a
 * new command is safe before anyone thinks about it. `install` takes it itself, after its download (commands.ts).
 */
const NO_LOCK = new Set(["ui", "status", "list", "show", "projects", "outdated", "usage", "check", "search", "install", "version", "help"]);
/** Commands that only list when they get no argument (`skilllib global`, `skilllib restore`): then they don't wait either. */
const LISTS_BARE = new Set(["global", "restore", "harnesses", "folders", "agent-skill"]);
```

3. In `main()`, directly **before** the line
   `// After an upgrade, an installed skilllib skill should describe the CLI that's now installed.`
   add:

```ts
  // One run at a time changes skills and pins. A dry run, a plain doctor and a bare listing only read.
  const lists = LISTS_BARE.has(command ?? "") && !args.positional.length;
  const reads = NO_LOCK.has(command ?? "") || lists || (command === "doctor" && !args.fix) || args.dryRun;
  if (command !== undefined && command in FLAGS_OF && !reads) {
    acquireLock();
    // No signal handlers: the commands are synchronous, so a handler would hold Ctrl-C back until the work ends.
    // A run that a signal stops leaves a lock with a dead pid, and the next run takes it over.
    process.on("exit", releaseLock);
  }
```

   Notes for you:
   - `command === undefined` is bare `skilllib` (the app, or the piped
     overview). It takes no lock.
   - `command in FLAGS_OF` is false for `--version`, `-v`, `--help`, `-h` and
     for an unknown command. They take no lock.
   - `main().catch(...)` ends with `process.exit(1)`. That fires the `"exit"`
     event, so a failed command also releases the lock.

**Verify**: `pnpm type-check` → exit 0. Then
`bun test --timeout 20000 src/lock.test.ts` → `0 fail` (all five tests).

### Step 4: `install` takes the lock after its download

In `src/commands.ts`:

1. Add an import next to the other local imports at the top:

```ts
import { acquireLock, releaseLock } from "./lock.js";
```

2. In `export async function install`, replace

```ts
      const installed = installFound(resolved.dirs, "owner" in spec ? `${spec.owner}/${spec.repo}` : resolved.source, {
        force: args.force,
        global: args.global,
        allowTracked: args.allowTracked,
      });
      results.push(...installed);
```

   with

```ts
      // Only now, not during the download (up to two minutes): another run must not wait that long.
      acquireLock();
      let installed: InstalledSkill[];
      try {
        installed = installFound(resolved.dirs, "owner" in spec ? `${spec.owner}/${spec.repo}` : resolved.source, {
          force: args.force,
          global: args.global,
          allowTracked: args.allowTracked,
        });
      } finally {
        releaseLock();
      }
      results.push(...installed);
```

   `InstalledSkill` is already imported in this file (from `./install.js`).

**Verify**: `pnpm type-check` → exit 0.
`bun test --timeout 20000 src/install.test.ts src/commands.test.ts src/contract.test.ts` → `0 fail`.

### Step 5: Full check, then the README

**Verify**: `pnpm type-check && pnpm test` → exit 0, `0 fail`. The test named
`add --json in a sandbox that can't write ~/.skilllib still prints one result
and exits 0` passes (it is skipped on Windows and for root).

Commit steps 1 to 4 now (commit 1).

In `README.md`:

1. In the section "Command line", find the paragraph that starts with
   `A command exits 1 when it couldn't do all you asked`. Add this paragraph
   directly after it:

```
Only one command at a time changes your skills. A command that changes something waits for another skilllib run to finish (two agents, or two worktrees). After 30 seconds it stops with an error and changes nothing: run it again. `status`, `list` and the other commands that only read never wait.
```

2. In the table of the section "Files", add this row directly after the row
   for `~/.skilllib/usage-cache.json`:

```
| `~/.skilllib/.lock/` | There only while a command changes something, so two runs don't write over each other. Safe to delete when no skilllib command is running |
```

**Verify**: `grep -c "Only one command at a time" README.md` → `1`, and
`grep -c "skilllib/.lock" README.md` → `1`.

Commit the README (commit 2).

## Test plan

- `src/lock.test.ts` (new), five tests:
  1. The regression: two `add` runs at the same moment, four rounds. It fails
     before step 3.
  2. A held lock gives `{"error": …}`, exit 1, no change, and the other run's
     lock stays.
  3. Commands that only read do not wait: `status`, `list`, the bare
     listings (`global`, `restore`, `harnesses`), `doctor` without `--fix`,
     and `tidy --dry-run`.
  4. A lock of a dead process is taken over.
  5. The lock is released after success and after failure.
- Existing: the sandbox test in `src/commands.test.ts:741` proves that a run
  without write access still works.
- Not tested: `install` from the network (it needs a download), and a signal
  during a run.
- Pattern for the file: `src/contract.test.ts`.

## Done criteria

- [ ] `pnpm type-check` exits 0
- [ ] `pnpm test` exits 0 with `0 fail`; the five tests of `src/lock.test.ts` pass
- [ ] `bun test --timeout 20000 src/lock.test.ts` passes three times in a row (the first test is about timing)
- [ ] `grep -c "acquireLock()" src/index.ts src/commands.ts` → `1` for each file
- [ ] `grep -rn 'from "\./lock\.js"' src/tui` → no matches (a plain `lock.js` also matches the text `skills-lock.json`)
- [ ] `git status --short` lists only the five in-scope files (and `plans/`)
- [ ] `plans/README.md` status row updated

## STOP conditions

Stop and report if:

- The excerpts in "Current state" do not match the live code.
- In step 1, the first test passes three times in a row before the fix. Then
  the bug does not reproduce on your machine, and the test cannot prove the
  fix. Report the machine and the bun version.
- After step 3, the first test still fails in some runs. Report which round
  failed and what the pins were. Do not raise timeouts to make it pass.
- The sandbox test in `src/commands.test.ts` fails after step 3.
- A test fails only on Windows in CI. Report the test and the output.
- `grep -rn "readdirSync(skilllibHome())" src` shows code that lists the
  state folder itself. Such code would see the `.lock` folder.

## Maintenance notes

- **A new command takes the lock by default.** Add it to `NO_LOCK` in
  `src/index.ts` only if it changes nothing that a second run could lose.
  A command that lists when it gets no argument goes in `LISTS_BARE`.
  Plans 006 and 007 add commands and subcommands; they rely on this default.
- **The terminal app takes no lock.** An action in the app at the same moment
  as a CLI command can still lose a pin. To close that, wrap each `ops`
  action in `src/tui/load.ts` in `acquireLock()` / `releaseLock()`. The app
  must not hold the lock while it is only open.
- **Read commands still write small things** without the lock (the repo list,
  the usage cache, a new library version). If one of those ever loses data
  that matters, give that one write the lock.
- **Taking over a left-over lock has a small race**: two waiting runs can
  both decide that the lock is left over, and the second can remove the lock
  the first one just took. It needs a crashed run and two waiting runs in the
  same 50 milliseconds. If it ever shows, take over by renaming the folder
  first.
- A lock older than 10 minutes counts as left over. No command should run
  that long. `doctor --fix` over many repos is the slowest one.
- **Do not add handlers for `SIGINT` or `SIGTERM`.** The first version of this
  plan had them. The commands are synchronous, so a handler runs only when
  the work ends, and Ctrl-C did not stop a command (found in the review of
  PR atralice/skillLib#149, 2026-12-07).
- Reviewer: check that no path holds the lock during a network call, and that
  `--json` still prints exactly one line when the wait times out.
