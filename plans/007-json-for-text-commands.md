# Plan 007: `link`, `tidy`, `restore` and `harnesses` print JSON for agents

> **Executor instructions**: This plan has four parts (A to D), one for each
> command, and a last part E for the docs. Do them in order. Follow each part
> step by step. Run every verification command and confirm the expected
> result before you go to the next step. If a "STOP condition" occurs, stop
> and report which parts are done. Do not improvise. When all parts are done,
> update the status row for this plan in `plans/README.md`, unless a reviewer
> dispatched you and told you they maintain the index.
>
> **Drift check (run first)**: `git diff --stat 97c3fb0..HEAD -- src/commands.ts src/json.ts src/output.ts src/index.ts src/contract.test.ts src/commands.test.ts skills/skilllib/SKILL.md README.md`
> If a listed file changed, compare the "Current state" excerpts with the live
> code. A mismatch in an excerpt is a STOP condition. Shifted line numbers
> alone are not. Changes from plans 005 and 006 are expected:
> - 005: `src/index.ts` has a `NO_LOCK` constant; `src/commands.ts` imports
>   `./lock.js`.
> - 006: `globalCommand` in `src/commands.ts` has `add` and `remove`;
>   `src/json.ts` has `GlobalJson`; line 11 of `skills/skilllib/SKILL.md` no
>   longer names `global`; the `--json` lists in `README.md` and in `HELP`
>   say `global`, not `global move`.

## Status

- **Priority**: P2
- **Effort**: M (each part is S)
- **Risk**: LOW (text output does not change; JSON is added)
- **Depends on**: none hard. Do it after plans 005 and 006: all three edit `src/commands.ts`, `src/json.ts`, `skills/skilllib/SKILL.md` and `README.md`.
- **Category**: direction
- **Planned at**: commit `97c3fb0`, 2026-11-14

## Why this matters

Agents are the main user of skilllib. They call it with `--json` and parse
one line. Nine commands print text only. An agent needs four of them to
manage skills for any agent program:

- `harnesses`: which agent programs the user has, and which folders a new
  skill goes in. Without it, an agent cannot tell why a skill is not visible
  to another agent.
- `restore`: the list of backups. Without it, an agent cannot tell the user
  what can be put back.
- `link`: which skills were linked for the other agents, and which links were
  held back.
- `tidy`: what a cleanup would change (`--dry-run`), and which copies differ
  and need the user's decision.

Today an agent must read the text on stderr and guess. After this plan each
of the four prints one line of JSON with `--json`. The other five (`new`,
`folders`, `scan`, `unhide`, and `search` without `--json`) stay text only:
their exit code is all an agent needs.

## Current state

Files:

- `src/commands.ts`: the commands `harnessesCommand` (line 945), `restore`
  (line 631), `link` (line 963), `tidy` (line 1072).
- `src/json.ts`: the public types of every `--json` output.
- `src/output.ts`: `json(output, data)` prints the one JSON line. Its
  `JsonOutputs` type maps each output name to a public type. In JSON mode,
  `info`, `success` and `warn` print to **stderr** (`const out = (msg) =>
  (jsonMode ? console.error(msg) : console.log(msg))`), and `error` always
  prints to stderr. So the existing text of these commands already stays off
  stdout with `--json`; this plan only adds the JSON line.
- `src/index.ts`: `HELP` (its `--json` line lists the commands that print
  JSON).
- `src/contract.test.ts`: one table row for each `--json` command.
- `src/commands.test.ts`: CLI tests. Helper `cli(cwd, ...args)` returns
  `{ code, out, err }`. Its `beforeEach` sets the harnesses to `claude-code`
  and `codex`, makes a library skill `alpha`, and a global skill `mine` in
  `~/.claude/skills`. `tmp` is the temp home folder.

`harnessesCommand`, `src/commands.ts:944-961`:

```ts
/** Show or set the harnesses you use: skilllib harnesses claude-code cursor codex zed grok */
export function harnessesCommand(args: Args) {
  const ids = HARNESSES.map((h) => h.id);
  if (args.positional.length) {
    const unknown = args.positional.filter((p) => !ids.includes(p as HarnessId));
    if (unknown.length) {
      throw new Error(`Unknown harness: ${unknown.join(", ")}. Choose from: ${ids.join(", ")}`);
    }
    setHarnesses(args.positional as HarnessId[]);
    success(`Using ${args.positional.join(", ")}`);
  }
  const enabled = enabledHarnesses();
  for (const h of HARNESSES) {
    info(`${enabled.includes(h.id) ? green("◉") : dim("○")} ${h.name.padEnd(18)} ${dim(`reads ${h.projectDirs.join(", ")}${h.installed() ? " · detected" : ""}`)}`);
  }
  info(dim(`\nNew installs go to ${installDirs(enabled).join(" (real copy) + ")}${installDirs(enabled).length > 1 ? " (link)" : ""}.`));
}
```

`src/harnesses.ts` exports `installDirs(enabled)` (project folders a new
skill goes in: the real copy first, then links) and
`globalInstallDirs(enabled)` (the same for global folders, as full paths).
`HARNESSES` has about 70 entries; each has `id` and `installed()`.

`restore`, `src/commands.ts:631-652`:

```ts
export function restore(args: Args) {
  const backups = [...listBackups(), ...pluginBackups()];
  const name = args.positional[0];
  if (!name) {
    if (backups.length === 0) return info("Nothing to restore.");
    table(backups.map((b) => ({ Skill: b.name, From: backupFrom(b), Moved: b.movedAt })));
    info(dim("\n→ skilllib restore <name>"));
    return;
  }
  const newest = backups.find((b) => b.name === name);
  if (!newest) throw new Error(`No backup named ${name} (skilllib restore lists them; a skill removed from a repo that your library has comes back with skilllib add ${name})`);
  // Copies moved out in one go come back together.
  const failures: string[] = [];
  for (const backup of movedTogether(backups, newest)) {
    const r = backup.kind === "plugin" ? restorePlugin(backup) : restoreBackup(backup);
    if (r.ok) success(`Restored ${name} to ${tildify(r.to)}`);
    else failures.push(r.reason);
  }
  // A stopping error, as every command's: with --json it's {"error"} on stdout.
  if (failures.length) throw new Error(`Can't restore ${name}: ${failures.join("; ")}`);
}
```

The `Backup` type, `src/library.ts:1409`:

```ts
export type Backup = { name: string; kind: "trash" | "global-backup" | "tidy-backup" | "edit-backup" | "plugin"; path: string; movedAt: string; from: string };
```

`backupFrom(b)` returns a label such as `library (deleted)` or
`~/Projects/web/.cursor/skills`. `restoreBackup` and `restorePlugin` return
`{ ok: true; to: string } | { ok: false; reason: string }`.

`link`, `src/commands.ts:963-992`:

```ts
/** Makes every skill in the project (or --all projects) usable by every harness you use. */
export function link(args: Args) {
  const roots = projectsFor(args);
  for (const root of roots) {
    // --allow-tracked is for this run only; the app's "Add links everywhere" is what remembers the repo.
    const res = linkAll(root, { allowTracked: args.allowTracked });
    const label = args.all ? `${basename(root)}: ` : "";
    if (res.linked.length) success(`${label}linked ${res.linked.length} skill(s) for your other agents`);
    else if (!args.all && !res.blocked.length && !res.uncommitted.length && !res.inTheWay.length) {
      // A pinned skill whose folder isn't there (or is a file) loads for no agent: that's sync's to fix, not link's.
      const missing = projectStatus(root).filter((s) => s.state === "folder missing").map((s) => s.name);
      if (missing.length) warn(`Nothing to link; ${missing.join(", ")} ${missing.length === 1 ? "isn't" : "aren't"} installed here (skilllib sync, or skilllib doctor says what's in the way)`);
      else success("Every skill here is already usable by all your agents");
    }
    if (res.inTheWay.length) {
      process.exitCode = 1;
      error(`${label}some skills weren't linked everywhere: ${inTheWaySaid(root, res.inTheWay)}. Clear the way, then link again`);
    }
    if (res.blocked.length) {
      // Some agents still can't see some skills: that's a failure for scripts and agents.
      process.exitCode = 1;
      error(`${label}git tracks ${res.blocked.join(", ")}, so ${res.linked.length ? "some skills weren't" : "nothing was"} linked there; re-run with --allow-tracked to link there too`);
    }
    if (res.uncommitted.length) {
      process.exitCode = 1;
      warn(
        `${label}${res.uncommitted.join(", ")} ${res.uncommitted.length === 1 ? "isn't" : "aren't"} committed, so not linked into folders git tracks (teammates would get broken links); commit ${res.uncommitted.length === 1 ? "it" : "them"} first`,
      );
    }
  }
}
```

`linkAll` (`src/library.ts:767`) returns
`{ linked: { name: string; into: string[] }[]; blocked: string[]; uncommitted: string[]; inTheWay: string[] }`.

`tidy`, `src/commands.ts:1072-1143`. The part after the argument checks:

```ts
  const reports: { label: string; report: TidyReport }[] = targets.map((root) =>
    root === null ? { label: "global folders", report: planGlobalTidy({ keep: keepFor(null) }) } : { label: basename(root), report: planProjectTidy(root, { keep: keepFor(root) }) },
  );

  let held = 0;
  let changed = 0;
  for (const { label, report } of reports) {
    const plans = report.plans.filter((p) => !names.length || names.includes(p.name));
    const conflicts = report.conflicts.filter((c) => !names.length || names.includes(c.name));
    // A skill you named that tidy has to leave alone isn't done: said below, and the command exits 1.
    // Only one left differing from the rest: a lone link out of the repo has nothing to tidy.
    const skippedNamed = names.length ? report.skipped.filter((x) => names.includes(x.name) && x.differs) : [];
    if (skippedNamed.length) process.exitCode = 1;
    if (!plans.length && !conflicts.length && !skippedNamed.length && !args.all) success(`${label}: nothing to tidy (no extra copies or links)`);
    for (const plan of plans) {
      // The dry run says what the real one would do: the same steps held back unless --allow-git.
      const wouldHold = args.allowGit ? [] : gitVisibleSteps(plan);
      const result = args.dryRun ? { applied: plan.steps.filter((s) => !wouldHold.includes(s)), held: wouldHold } : applyTidy(plan, { git: args.allowGit ? "go" : "keep" });
      if (result.applied.length) info(`${args.dryRun ? dim("would") : green("✓")} ${label} · ${plan.name}: ${result.applied.map((s) => describeStep(s, plan.root)).join(", ")}`);
      for (const step of result.held) info(`${yellow("!")} ${label} · ${plan.name}: ${args.dryRun ? "would be held" : "held"} back, git would see it: ${describeStep(step, plan.root)}`);
      held += result.held.length;
      changed += result.applied.length;
    }
    // You picked a copy that couldn't win, or named a skill whose copies differ and picked none: not done.
    if (conflicts.length && (args.keep || names.length)) process.exitCode = 1;
    for (const c of conflicts) {
      warn(`${label} · ${c.name}: the copies differ`);
      for (const copy of c.copies) {
        const runs = copy.runs.map((id) => harness(id).name);
        info(`    ${folderLabel(c.root, copy.dir)}${runs.length ? dim(`  run by ${runs.join(", ")}`) : ""}${c.managed === copy.dir ? dim("  (skilllib's copy)") : ""}`);
      }
      const pick = folderLabel(c.root, c.managed ?? c.copies[0]!.dir);
      info(dim(`    keep one: skilllib tidy ${c.name}${args.global ? " --global" : ""} --keep ${pick}`));
    }
    for (const s of report.skipped.filter((x) => !names.length || names.includes(x.name))) info(dim(`- ${label} · ${s.name}: skipped, ${s.reason}`));
  }
  if (args.dryRun) info(dim("\nNothing changed (--dry-run)."));
  else if (changed) info(dim(`\nReplaced copies are in ${tildify(join(skilllibHome(), "tidy-backup"))}; \`skilllib restore\` puts them back.`));
  if (held) {
    // Not everything asked was done: exit 1, as link does when git blocks a link.
    process.exitCode = 1;
    info(dim(`${held} change${held === 1 ? "" : "s"} held back because git would see them. Re-run with --allow-git to make them.`));
  }
}
```

The types it uses, `src/tidy.ts:22-43`:

```ts
export type TidyStep =
  | { kind: "link"; path: string; target: string }
  | { kind: "unlink"; path: string }
  | { kind: "replace"; path: string; target: string; differs?: true }
  | { kind: "remove"; path: string; differs?: true };

/** What tidy would do for one skill. `root` is null for the global folders. */
export type TidyPlan = { name: string; root: string | null; primary: string; steps: TidyStep[] };

export type Conflict = {
  name: string;
  root: string | null;
  copies: { dir: string; path: string; runs: HarnessId[] }[];
  managed?: string;
};

export type TidyReport = { plans: TidyPlan[]; conflicts: Conflict[]; skipped: { name: string; reason: string; differs?: boolean }[] };
```

`describeStep(step, root)` (`src/tidy.ts:319`) returns a short sentence such
as `link .claude/skills/x`, `remove extra link .agents/skills/x`,
`.claude/skills/x: duplicate copy → link`. `folderLabel(root, dir)` returns
`.claude/skills` in a repo and `~/.agents/skills` for a global folder.

`src/output.ts`, the end of `type JsonOutputs`:

```ts
  "agent-skill": AgentSkillJson;
  help: HelpJson;
  version: VersionJson;
  /** Any command that fails: exit code 1, and the reason (also on stderr). */
  error: ErrorJson;
};
```

`src/json.ts` ends with:

```ts
/** `skilllib help --json`: the help text. */
export type HelpJson = { help: string };

/** `skilllib --version --json`: the version, as a JSON string. */
export type VersionJson = string;
```

`src/json.ts` already imports `HarnessId` (`import type { HarnessId } from "./harnesses.js";`).

`skills/skilllib/SKILL.md` at commit `97c3fb0`:

- Line 11 holds the list of commands that print messages only:
  `` `link`, `tidy`, `global` (its listing, `keep` and `unkeep`), `restore`, `new`, `folders`, `harnesses`, `scan`, `search` (without `--json`) and `unhide` print messages only (read the exit code). ``
  (After plan 006 the list starts with `` `link`, `tidy`, `restore`, `new`, … ``.)
- Line 24 starts with `` Also: `usage --json` `` and ends with
  `` `doctor --json` (every issue in every repo and globally, each with an `id`). ``

`README.md`, section "Command line": the sentence that starts with
`` It works with `status`, `list`, `show`, `` lists the `--json` commands.

Rules of the repo (`AGENTS.md`):

- When you change a command, update in the same change: `HELP` in
  `src/index.ts`, `skills/skilllib/SKILL.md`, and the list of `--json`
  commands in `README.md`.
- With `--json`, stdout has exactly one line of JSON; messages go to stderr.
  A command that did not do all that was asked exits 1. A stopping error
  prints `{"error": "..."}` and exits 1.
- `src/json.ts` has the public types. You can add a type or a field. Do not
  remove or rename a field.
- Agents pay for every token: the JSON is compact, and a field at its usual
  value is left out.
- `skills/skilllib/SKILL.md` loads into every agent session. Keep it short.
- TypeScript strict, ESM, local imports end in `.js`, no `any`, no
  `@ts-ignore`. Comments say why, in short sentences. Test names are full
  sentences. A test that makes symlinks uses
  `test.skipIf(process.platform === "win32")`.

## Commands you will need

| Purpose | Command | Expected on success |
|---|---|---|
| Install | `pnpm install` | exit 0 |
| Type check | `pnpm type-check` | exit 0, no errors |
| Command tests | `bun test --timeout 20000 src/commands.test.ts` | `0 fail` |
| Contract tests | `bun test --timeout 20000 src/contract.test.ts` | `0 fail` |
| All tests (about 30 seconds) | `pnpm test` | `0 fail` |

## Scope

**In scope** (the only files you modify):

- `src/commands.ts` (the four command functions, imports)
- `src/json.ts` (four new types)
- `src/output.ts` (four lines in `JsonOutputs`, the type import)
- `src/index.ts` (only the `--json` line of `HELP`)
- `src/commands.test.ts`, `src/contract.test.ts`
- `skills/skilllib/SKILL.md`, `README.md`

**Out of scope** (do NOT touch):

- The text that these commands print without `--json`. It must stay
  byte-for-byte the same.
- The exit codes. Every `process.exitCode = 1` and every `throw` stays.
- `src/tidy.ts`, `src/library.ts`, `src/harnesses.ts`, `src/plugins.ts`: use
  what they export.
- `new`, `folders`, `scan`, `unhide`: they stay text only.
- `src/tui/*`.

## Git workflow

- Work in a git worktree of your own:
  `git worktree add <folder> -b advisor/007-json-for-text-commands origin/main`.
  If `git status --short` shows changed files that you did not make, STOP.
- One commit for each of parts A to D, then one for part E:
  - A: `feat: harnesses --json lists your agents and where skills go`
  - B: `feat: restore --json lists the backups and what was restored`
  - C: `feat: link --json says what was linked and what was held back`
  - D: `feat: tidy --json says what changed, what differs and what was skipped`
  - E: `docs: the manual, the help and the README name the four new --json commands`
- Messages are Conventional Commits, as in `git log`.
- Do NOT push or open a PR unless the operator told you to.

---

## Part A: `harnesses --json`

### Step A1: The type

In `src/json.ts`, add at the end of the file:

```ts
/** `skilllib harnesses [id...] --json`: the agents you use, after any change. */
export type HarnessesJson = {
  /** The agents skilllib installs for. */
  agents: HarnessId[];
  /** Agents found on this machine that you don't use. */
  detected: HarnessId[];
  /** Project folders a skill you add goes in: the real copy first, then its links. */
  installDirs: string[];
  /** The same for a global skill, as full paths. */
  globalDirs: string[];
};
```

In `src/output.ts`, add `HarnessesJson` to the type import from `./json.js`
and add `harnesses: HarnessesJson;` to `JsonOutputs`, directly before the
`help: HelpJson;` line.

### Step A2: The command

In `src/commands.ts`:

1. Add `globalInstallDirs` to the import from `./harnesses.js`.
2. In `harnessesCommand`, directly after `const enabled = enabledHarnesses();`
   add:

```ts
  // For agents: the ones in use and the ones found here, not all seventy.
  if (args.json) {
    return json("harnesses", {
      agents: enabled,
      detected: HARNESSES.filter((h) => !enabled.includes(h.id) && h.installed()).map((h) => h.id),
      installDirs: installDirs(enabled),
      globalDirs: globalInstallDirs(enabled),
    });
  }
```

**Verify**: `pnpm type-check` → exit 0.

### Step A3: Tests

In `src/contract.test.ts`, add this row at the end of the `rows` table,
before the `search` row:

```ts
  () => ({ name: "harnesses", args: ["harnesses"], code: 0 }),
```

In `src/commands.test.ts`, add at the end of the file:

```ts
test("harnesses --json lists the agents you use and where a new skill goes for them", () => {
  const before = JSON.parse(cli(tmp, "harnesses", "--json").out);
  expect(before.agents).toEqual(["claude-code", "codex"]);
  // Claude Code doesn't read .agents/skills and Codex doesn't read .claude/skills: a copy and a link.
  expect(before.installDirs).toEqual([".agents/skills", ".claude/skills"]);
  expect(before.globalDirs).toEqual([join(tmp, ".claude", "skills"), join(tmp, ".agents", "skills")]);
  expect(before.detected).not.toContain("claude-code");

  const r = cli(tmp, "harnesses", "claude-code", "--json");
  expect(r.code).toBe(0);
  expect(r.out.trim().split("\n")).toHaveLength(1);
  expect(JSON.parse(r.out)).toMatchObject({ agents: ["claude-code"], installDirs: [".claude/skills"] });
});
```

**Verify**: `bun test --timeout 20000 src/commands.test.ts src/contract.test.ts`
→ `0 fail`. Commit part A.

---

## Part B: `restore --json`

### Step B1: The type

In `src/json.ts`, add at the end of the file:

```ts
/** `skilllib restore [name] --json`: without a name, what can be put back; with one, what was. */
export type RestoreJson = {
  /** Newest first. `from` is where it was, as a label: "library (deleted)" or its folder. */
  backups?: { name: string; kind: "trash" | "global-backup" | "tidy-backup" | "edit-backup" | "plugin"; from: string; movedAt: string }[];
  /** Copies moved out together come back together. */
  restored?: { name: string; to: string }[];
};
```

In `src/output.ts`, add `RestoreJson` to the type import and
`restore: RestoreJson;` to `JsonOutputs`, before `help: HelpJson;`.

### Step B2: The command

In `src/commands.ts`, in `restore`:

1. Replace

```ts
  if (!name) {
    if (backups.length === 0) return info("Nothing to restore.");
```

   with

```ts
  if (!name) {
    if (args.json) return json("restore", { backups: backups.map((b) => ({ name: b.name, kind: b.kind, from: backupFrom(b), movedAt: b.movedAt })) });
    if (backups.length === 0) return info("Nothing to restore.");
```

2. Replace

```ts
  const failures: string[] = [];
  for (const backup of movedTogether(backups, newest)) {
    const r = backup.kind === "plugin" ? restorePlugin(backup) : restoreBackup(backup);
    if (r.ok) success(`Restored ${name} to ${tildify(r.to)}`);
    else failures.push(r.reason);
  }
  // A stopping error, as every command's: with --json it's {"error"} on stdout.
  if (failures.length) throw new Error(`Can't restore ${name}: ${failures.join("; ")}`);
```

   with

```ts
  const failures: string[] = [];
  const restored: { name: string; to: string }[] = [];
  for (const backup of movedTogether(backups, newest)) {
    const r = backup.kind === "plugin" ? restorePlugin(backup) : restoreBackup(backup);
    if (r.ok) {
      success(`Restored ${name} to ${tildify(r.to)}`);
      restored.push({ name, to: r.to });
    } else failures.push(r.reason);
  }
  // A stopping error, as every command's: with --json it's {"error"} on stdout.
  if (failures.length) throw new Error(`Can't restore ${name}: ${failures.join("; ")}`);
  if (args.json) json("restore", { restored });
```

**Verify**: `pnpm type-check` → exit 0.

### Step B3: Tests

In `src/contract.test.ts`, add after the `harnesses` row:

```ts
  () => ({ name: "restore", args: ["restore"], code: 0 }),
  () => ({ name: "restore of a name with no backup", args: ["restore", "nope"], code: 1, error: true }),
```

In `src/commands.test.ts`, add at the end of the file:

```ts
test("restore --json lists what can be put back, and then says where it put it", () => {
  const repo = join(tmp, "code", "web");
  mkdirSync(join(repo, ".git"), { recursive: true });
  // Moving the global skill into the repo leaves its global copy in the backups.
  expect(cli(repo, "global", "move", "mine", "--to", repo).code).toBe(0);
  const listed = JSON.parse(cli(repo, "restore", "--json").out);
  expect(listed.backups).toEqual([expect.objectContaining({ name: "mine", kind: "global-backup", from: "~/.claude/skills" })]);

  const r = cli(repo, "restore", "mine", "--json");
  expect(r.code).toBe(0);
  expect(JSON.parse(r.out)).toEqual({ restored: [{ name: "mine", to: join(tmp, ".claude", "skills", "mine") }] });
  expect(JSON.parse(cli(repo, "restore", "--json").out)).toEqual({ backups: [] });
});
```

**Verify**: `bun test --timeout 20000 src/commands.test.ts src/contract.test.ts`
→ `0 fail`. Commit part B.

---

## Part C: `link --json`

### Step C1: The type

In `src/json.ts`, add at the end of the file:

```ts
/** `skilllib link [--all] --json`: one entry per project. */
export type LinkJson = {
  project: string;
  path: string;
  /** Skills that got links, and the folders the links are in. */
  linked: { name: string; into: string[] }[];
  /** Folders git tracks: no link was added there. `--allow-tracked` adds it. */
  blocked?: string[];
  /** Skills kept out of folders git tracks, because git doesn't have their real copy: commit them first. */
  uncommitted?: string[];
  /** Something else is where a link goes (a file, or another copy). */
  inTheWay?: string[];
}[];
```

In `src/output.ts`, add `LinkJson` to the type import and `link: LinkJson;`
to `JsonOutputs`, before `help: HelpJson;`.

### Step C2: The command

In `src/commands.ts`:

1. Add `LinkJson` to the `import type { … } from "./json.js";` line.
2. In `link`, directly after `const roots = projectsFor(args);` add:

```ts
  const results: LinkJson = [];
```

3. Directly after the line
   `const res = linkAll(root, { allowTracked: args.allowTracked });` add:

```ts
    results.push({
      project: basename(root),
      path: root,
      linked: res.linked,
      ...(res.blocked.length ? { blocked: res.blocked } : {}),
      ...(res.uncommitted.length ? { uncommitted: res.uncommitted } : {}),
      ...(res.inTheWay.length ? { inTheWay: res.inTheWay } : {}),
    });
```

4. Directly after the closing `}` of the `for (const root of roots)` loop,
   before the closing `}` of the function, add:

```ts
  if (args.json) json("link", results);
```

**Verify**: `pnpm type-check` → exit 0.

### Step C3: Tests

In `src/contract.test.ts`, add after the `restore` rows:

```ts
  () => ({ name: "link", args: ["link"], code: 0 }),
```

In `src/commands.test.ts`, add at the end of the file:

```ts
test.skipIf(process.platform === "win32")("link --json names the skills it linked and the folders the links went in", () => {
  const repo = join(tmp, "code", "web");
  mkdirSync(join(repo, ".git"), { recursive: true });
  expect(cli(repo, "add", "alpha").code).toBe(0);
  // Claude Code's link goes missing: only Codex can use alpha now.
  rmSync(join(repo, ".claude", "skills", "alpha"), { recursive: true, force: true });

  const r = cli(repo, "link", "--json");
  expect(r.code).toBe(0);
  expect(r.out.trim().split("\n")).toHaveLength(1);
  expect(JSON.parse(r.out)).toEqual([{ project: "web", path: repo, linked: [{ name: "alpha", into: [".claude/skills"] }] }]);
  expect(lstatSync(join(repo, ".claude", "skills", "alpha")).isSymbolicLink()).toBe(true);
  // Nothing left to link: an empty list, and still exit 0.
  expect(JSON.parse(cli(repo, "link", "--json").out)).toEqual([{ project: "web", path: repo, linked: [] }]);
});
```

**Verify**: `bun test --timeout 20000 src/commands.test.ts src/contract.test.ts`
→ `0 fail`. If the new test fails only because `into` has another spelling
(for example a full path), correct the expected value to what the command
prints and say so in your report. Any other failure: STOP conditions.
Commit part C.

---

## Part D: `tidy --json`

### Step D1: The type

In `src/json.ts`, add at the end of the file:

```ts
/** `skilllib tidy [--all|--global] [--dry-run] --json`: one entry per project, or one for the global folders. */
export type TidyJson = {
  /** The project's name, or "global folders". */
  where: string;
  /** The project's folder; null for the global folders. */
  path: string | null;
  /** Per skill: what was done (with --dry-run: what would be), and what was held back because git would see it (--allow-git makes those). */
  changes: { skill: string; applied: string[]; held: string[] }[];
  /** Copies that differ: the user picks one with `skilllib tidy <skill> --keep <dir>`. `runs`: the agents that run that copy. */
  conflicts: { skill: string; copies: { dir: string; runs: HarnessId[] }[]; managed?: string }[];
  /** Skills tidy leaves alone, and why. */
  skipped: { skill: string; reason: string }[];
}[];
```

In `src/output.ts`, add `TidyJson` to the type import and `tidy: TidyJson;`
to `JsonOutputs`, before `help: HelpJson;`.

### Step D2: The command

In `src/commands.ts`:

1. Add `TidyJson` to the `import type { … } from "./json.js";` line.
2. In `tidy`, replace

```ts
  const reports: { label: string; report: TidyReport }[] = targets.map((root) =>
    root === null ? { label: "global folders", report: planGlobalTidy({ keep: keepFor(null) }) } : { label: basename(root), report: planProjectTidy(root, { keep: keepFor(root) }) },
  );
```

   with

```ts
  const reports: { label: string; root: string | null; report: TidyReport }[] = targets.map((root) =>
    root === null ? { label: "global folders", root, report: planGlobalTidy({ keep: keepFor(null) }) } : { label: basename(root), root, report: planProjectTidy(root, { keep: keepFor(root) }) },
  );
  const results: TidyJson = [];
```

3. Replace the loop header
   `for (const { label, report } of reports) {` with
   `for (const { label, root, report } of reports) {`, and add directly after
   it, as the first line of the loop body:

```ts
    const result_: TidyJson[number] = { where: label, path: root, changes: [], conflicts: [], skipped: [] };
    results.push(result_);
```

4. Inside `for (const plan of plans) {`, directly after the two lines
   `held += result.held.length;` and `changed += result.applied.length;`,
   add:

```ts
      result_.changes.push({ skill: plan.name, applied: result.applied.map((s) => describeStep(s, plan.root)), held: result.held.map((s) => describeStep(s, plan.root)) });
```

5. Inside `for (const c of conflicts) {`, as its first line, add:

```ts
      result_.conflicts.push({
        skill: c.name,
        copies: c.copies.map((copy) => ({ dir: folderLabel(c.root, copy.dir), runs: copy.runs })),
        ...(c.managed ? { managed: folderLabel(c.root, c.managed) } : {}),
      });
```

6. Replace the line

```ts
    for (const s of report.skipped.filter((x) => !names.length || names.includes(x.name))) info(dim(`- ${label} · ${s.name}: skipped, ${s.reason}`));
```

   with

```ts
    for (const s of report.skipped.filter((x) => !names.length || names.includes(x.name))) {
      info(dim(`- ${label} · ${s.name}: skipped, ${s.reason}`));
      result_.skipped.push({ skill: s.name, reason: s.reason });
    }
```

7. At the very end of the function, after the `if (held) { … }` block, add:

```ts
  if (args.json) json("tidy", results);
```

**Verify**: `pnpm type-check` → exit 0.

### Step D3: Tests

In `src/contract.test.ts`, add after the `link` row:

```ts
  () => ({ name: "tidy as a dry run", args: ["tidy", "--dry-run"], code: 0 }),
  () => ({ name: "tidy of a name no skill has", args: ["tidy", "nope"], code: 1, error: true }),
```

In `src/commands.test.ts`, add at the end of the file:

```ts
test.skipIf(process.platform === "win32")("tidy --json says what a dry run would change, then what the real run changed", () => {
  const repo = join(tmp, "code", "web");
  mkdirSync(join(repo, ".git"), { recursive: true });
  // The same skill as two real copies: one folder for each agent.
  for (const dir of [".claude/skills", ".agents/skills"]) {
    mkdirSync(join(repo, dir, "twice"), { recursive: true });
    writeFileSync(join(repo, dir, "twice", "SKILL.md"), "---\ndescription: d\n---\nbody\n");
  }

  const dry = cli(repo, "tidy", "--dry-run", "--json");
  expect(dry.code).toBe(0);
  expect(dry.out.trim().split("\n")).toHaveLength(1);
  const [plan] = JSON.parse(dry.out);
  expect(plan).toMatchObject({ where: "web", path: repo, conflicts: [], changes: [{ skill: "twice", held: [] }] });
  expect(plan.changes[0].applied).toHaveLength(1);
  // A dry run changes nothing: both are still real folders.
  expect(lstatSync(join(repo, ".claude", "skills", "twice")).isSymbolicLink()).toBe(false);
  expect(lstatSync(join(repo, ".agents", "skills", "twice")).isSymbolicLink()).toBe(false);

  const real = cli(repo, "tidy", "--json");
  expect(real.code).toBe(0);
  expect(JSON.parse(real.out)[0].changes).toEqual(plan.changes);
  const links = [".claude/skills", ".agents/skills"].filter((dir) => lstatSync(join(repo, dir, "twice")).isSymbolicLink());
  expect(links).toHaveLength(1);
});

test("tidy --json lists copies that differ as a conflict, with the agents that run each", () => {
  const repo = join(tmp, "code", "web");
  mkdirSync(join(repo, ".git"), { recursive: true });
  for (const [dir, body] of [[".claude/skills", "one"], [".agents/skills", "two"]] as const) {
    mkdirSync(join(repo, dir, "twice"), { recursive: true });
    writeFileSync(join(repo, dir, "twice", "SKILL.md"), `---\ndescription: d\n---\n${body}\n`);
  }
  const r = cli(repo, "tidy", "--json");
  // No name and no --keep: the conflict is reported, and nothing was asked that wasn't done.
  expect(r.code).toBe(0);
  const [report] = JSON.parse(r.out);
  expect(report.changes).toEqual([]);
  expect(report.conflicts).toEqual([
    {
      skill: "twice",
      copies: expect.arrayContaining([
        { dir: ".claude/skills", runs: ["claude-code"] },
        { dir: ".agents/skills", runs: ["codex"] },
      ]),
    },
  ]);
});
```

**Verify**: `bun test --timeout 20000 src/commands.test.ts src/contract.test.ts`
→ `0 fail`. If a new test fails, use these rules and no others:

1. In the first test, `changes[0].held` is not empty (git would see the
   change in this test repo) → add `"--allow-git"` to both `cli(repo, "tidy",
   …)` calls of that test, and say so in your report.
2. In the second test, `copies` has the right folders and another `runs`
   value → correct the expected `runs` to what the command prints, and say so
   in your report.
3. Any other failure → STOP conditions.

Commit part D.

---

## Part E: The manual, the help and the README

### Step E1: `HELP` in `src/index.ts`

In the `--json` line of `HELP`, the list ends with
`install search check plugin)`. Replace that with
`install search check plugin link tidy restore harnesses)`.

**Verify**: `pnpm dev help | grep -c "link tidy restore harnesses"` → `1`.

### Step E2: `skills/skilllib/SKILL.md`

First run `wc -w skills/skilllib/SKILL.md` and note the number.

1. In line 11, in the list of commands that print messages only, delete
   these four names and their commas: `` `link` ``, `` `tidy` ``,
   `` `restore` ``, `` `harnesses` ``. After the edit, the list is:

```
`new`, `folders`, `scan`, `search` (without `--json`) and `unhide` print messages only (read the exit code).
```

   If the list still names `` `global` (its listing, `keep` and `unkeep`) ``
   (plan 006 is not done), keep that entry as the first one.

2. At the end of line 24 (it ends with
   `` each with an `id`). ``), add one space and this text on the same line:

```
`harnesses --json`: the user's `agents`, and `installDirs`, the folders a skill you add goes in. `restore --json`: `backups`, what `restore <name>` puts back.
```

3. In the section "Changing", directly after the bullet that starts with
   `` - `uncommitted`: `` add this bullet:

```
- `link --json` prints, per project, `linked: [{name, into}]` plus any `blocked`, `uncommitted` or `inTheWay`. `tidy --dry-run --json` prints the `changes` it would make, `conflicts` (copies that differ: the user picks one, then `tidy <name> --keep <dir>`) and `skipped`.
```

**Verify**: `wc -w skills/skilllib/SKILL.md` → at most 75 words more than the
number you noted. `grep -c "harnesses --json" skills/skilllib/SKILL.md` → `1`.

### Step E3: `README.md`

In the section "Command line", in the sentence that lists the `--json`
commands, replace `` `check` and `plugin`. `` with
`` `check`, `plugin`, `link`, `tidy`, `restore` and `harnesses`. ``

**Verify**: `grep -c '`restore` and `harnesses`' README.md` → `1`.

### Step E4: Full check

**Verify**: `pnpm type-check && pnpm test` → exit 0, `0 fail`.
`pnpm build` → exit 0. Commit part E.

## Test plan

- `src/contract.test.ts`: six new rows (`harnesses`, `restore`, `restore` of
  an unknown name, `link`, `tidy --dry-run`, `tidy` of an unknown name).
- `src/commands.test.ts`: five new tests, one for the data of each command
  (two for `tidy`: a dry run plus a real run, and a conflict).
- Not tested: `link --json` with `blocked` or `uncommitted` (it needs a real
  git repo with committed folders; `src/library.test.ts` covers `linkAll`),
  and `restore --json` of a plugin.
- Pattern: the tests near the end of `src/commands.test.ts`.

## Done criteria

- [ ] `pnpm type-check` exits 0
- [ ] `pnpm test` exits 0 with `0 fail`; the five new tests and six new rows pass
- [ ] `pnpm build` exits 0
- [ ] `grep -c "HarnessesJson\|RestoreJson\|LinkJson\|TidyJson" src/json.ts` → `4`
- [ ] `grep -c 'json("harnesses"\|json("restore"\|json("link"\|json("tidy"' src/commands.ts` → `5` (`restore` has two)
- [ ] `git diff origin/main -- src/commands.ts | grep -c '^-.*\(info\|success\|warn\|error\)('` → `2` (only the two lines that steps B2 and D2 rewrap; their text is unchanged)
- [ ] `git log --oneline origin/main..HEAD` shows five commits, in the order A to E
- [ ] `git status --short` lists only the eight in-scope files (and `plans/`)
- [ ] `plans/README.md` status row updated

## STOP conditions

Stop and report if:

- The excerpts in "Current state" do not match the live code (other than the
  expected changes of plans 005 and 006).
- A test that existed before this plan fails. That means the text output or
  an exit code changed.
- With `--json`, a command prints two lines on stdout. Find which `info`,
  `success` or `table` call wrote to stdout and report it; do not silence it
  with a new `if`.
- `harnesses --json` in the tests returns `installDirs` other than
  `[".agents/skills", ".claude/skills"]` for `claude-code` plus `codex`.
- You need to change a file outside the scope list.

## Maintenance notes

- `HarnessesJson`, `RestoreJson`, `LinkJson` and `TidyJson` are public types
  now. Fields can be added, not removed or renamed.
- `changes[].applied` and `held` in `TidyJson` are the sentences of
  `describeStep` (`src/tidy.ts`). They are for the agent to read to the user,
  not to parse. If an agent ever needs the parts, add fields; do not change
  the sentences' place.
- Still text only: `new`, `folders`, `scan`, `unhide`. `new` is the first one
  to do if agents start to write skills through skilllib: its result is the
  path of the new `SKILL.md`.
- Each new command with `--json` needs a row in `src/contract.test.ts`.
- `skills/skilllib/SKILL.md` grows by about 70 words here and about 60 in
  plan 006. It was 1617 words before both. A separate task can make it
  shorter (move the field lists into `skilllib help <command> --json`).
- Reviewer: run each of the four commands without `--json` before and after,
  and compare the output.
