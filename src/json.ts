/*
 * The shapes `skilllib <command> --json` prints, for scripts that read them:
 *
 *   import type { StatusJson } from "skilllib";
 *   const status: StatusJson = JSON.parse(execFileSync("skilllib", ["status", "--json"], { encoding: "utf-8" }));
 *
 * This file is the package's public types entry (types only: skilllib has no
 * runtime API), so everything it exports is public: a field is only removed or
 * changed in a major version. The commands print through `json(command, data)`
 * (output.ts), which takes these types, and build each object as its type, so
 * tsc flags a field these types don't declare.
 */
import type { AgentSkillState } from "./agentSkill.js";
import type { Finding, FindingRule } from "./audit.js";
import type { GitState } from "./git.js";
import type { HarnessId } from "./harnesses.js";
import type { Change, SkillState } from "./library.js";
import type { SourceKind } from "./sources.js";

export type { AgentSkillState, Finding, FindingRule, GitState, HarnessId, SkillState, SourceKind };

/*
 * What agents read (`status --json`, `list --json`). Agents pay for every
 * token, so the shapes are compact: skills that share every attribute are
 * grouped (one entry for a repo's 60 committed skills), attributes at their
 * usual value are left out, and descriptions only appear where they're needed
 * to choose (the library).
 */

/**
 * - library: added from your skills with skilllib (pinned in skilllib.json)
 * - repo:    the team's: committed to git (any skill folder), or in .agents/skills or .grok/skills
 * - local:   only on this machine: not committed, not managed by skilllib
 */
export type ProjectSource = "library" | "repo" | "local";

/** The repo's own skills (or its subfolders') that share every attribute. */
export type StatusSkillGroup = {
  source: ProjectSource;
  skills: string[];
  /** Folder with the real copy, when it isn't .claude/skills. */
  dir?: string;
  version?: number;
  /** Only when it isn't the usual one: "ok", "local only", or a repo skill's. */
  state?: SkillState;
  /** Newer library version, when there is one. */
  latest?: number;
  git?: GitState;
  /** Only when some of your agents don't load it here. */
  agents?: HarnessId[];
  /** In your personal pins (~/.skilllib/pins): only on your machines, kept out of git. */
  personal?: true;
};

/** Global skills that come from the same place and load in the same agents. */
export type StatusGlobalGroup = {
  source: SourceKind;
  /** e.g. "railway@claude-plugins-official", "vercel-labs/agent-skills", "~/.claude/skills". */
  from: string;
  agents: HarnessId[];
  skills: string[];
};

/**
 * Problems skilllib found here or in your global skills that share a cause and remedy: a `fix` is a
 * safe repair (`skilllib doctor --fix` runs it); `choices` need the user to decide.
 * `skilllib apply <id> [choice]` applies either, one problem at a time.
 */
export type StatusIssue = {
  problems: string[];
  /** One per problem, in the same order: what `skilllib apply` takes. */
  ids: string[];
  detail: string;
  fix?: string;
  choices?: string[];
};

/** `skilllib status --json`: everything your agents can use in this repo. */
export type StatusJson = {
  project: string;
  /** The repo's top-level files and folders (folders end in "/"), so an agent can read the right ones in one step. */
  files: string[];
  agents: HarnessId[];
  skills: StatusSkillGroup[];
  /** Skills in subfolders (monorepo packages), always with their `dir`: agents load them only when they work there. */
  nested?: StatusSkillGroup[];
  /** Skills that load in every repo, as this one loads them (its .claude/settings can turn a plugin on or off). */
  global: StatusGlobalGroup[];
  issues: StatusIssue[];
  /** Claude Code uses in this repo per skill, when there were any. */
  usesHere?: Record<string, number>;
};

/** `skilllib list --json`: your library; inside a repo, split into what it has and what it could add. */
export type ListJson = {
  /** Library skills the current project already has (names only). */
  inThisProject?: string[];
  /** The rest, with what's needed to choose: description, and the projects that use it. */
  skills: { name: string; description: string; projects?: string[] }[];
};

/** `skilllib show <name> --json` */
export type ShowJson = {
  name: string;
  description: string;
  path: string;
  /** Newest version in your library. */
  latest: number | null;
  /** Where it came from, e.g. a plugin or an `npx skills` repo; "" when unknown. */
  origin: string;
  /** Projects that have it in their skilllib.json. */
  projects: string[];
  /** The whole SKILL.md. */
  skillMd: string;
};

/** `skilllib projects --json` */
export type ProjectsJson = {
  name: string;
  path: string;
  skills: { name: string; managed: boolean; state: SkillState; version: number | null; latest: number | null }[];
}[];

/** One skill that `add`, `remove`, `sync` or `update` changed or skipped. */
export type ChangeJson = Change & {
  /** Where an installed, updated or reset skill now is: the real copy first, then its links. */
  dirs?: string[];
  /** Pinned in your personal pins, kept out of git: nothing to commit. */
  personal?: true;
};

/** `skilllib add|remove --json`, and `sync|update --json` without --all. */
export type ChangesJson = ChangeJson[];

/** `skilllib sync|update --all --json`: the changes in each project. */
export type AllChangesJson = { project: string; path: string; changes: ChangeJson[] }[];

/** `skilllib outdated [--all] --json` */
export type OutdatedJson = { project: string; path: string; skill: string; installed: number; latest: number; state: SkillState }[];

/** `skilllib import <dir>... --json` */
export type ImportJson = {
  path: string;
  /** Missing when the folder has no SKILL.md. */
  name?: string;
  status: "added" | "updated" | "unchanged" | "exists" | "no SKILL.md" | "skipped";
  /** Why it was skipped (a file in it couldn't be read, say), or what failed after it was imported. */
  reason?: string;
  /** Signs of a malicious skill. `import` reports them and still imports: the folder is already yours. */
  findings?: Finding[];
}[];

/** `skilllib doctor [--fix] --json` */
export type DoctorJson = {
  id: string;
  severity: "problem" | "suggestion";
  title: string;
  detail: string;
  /** A safe repair; `doctor --fix` runs it. */
  fix?: string;
  /**
   * Fixes that need a decision: `skilllib apply <id> <n>` runs the nth (from 1). An issue that spans repos can list
   * other choices inside one (status there), and then apply takes only the label: `skilllib apply <id> "<label>"`.
   */
  choices?: string[];
  /** With --fix: what running `fix` did. */
  fixed?: { ok: boolean; message: string };
}[];

/** Any command with --json that fails: it exits 1, and this is the one line on stdout. */
export type ErrorJson = { error: string };

/** `skilllib apply <issue-id> [choice] --json` */
export type ApplyJson = { id: string; applied: string; ok: boolean; message: string };

/** `skilllib global move <name>... --to <repo>... --json`: one entry per skill. */
export type GlobalMoveJson = {
  skill: string;
  /** Added to every repo and no longer global. When false, it still loads globally and `reason` says why. */
  moved: boolean;
  reason?: string;
  /** Links in a repo's packages now pointing at nothing (the repo's own copy serves them): remove them. */
  left?: string[];
  /** Signs of a malicious skill, when this put it in your library (missing when it was already there). They don't stop the move. */
  findings?: Finding[];
  projects: { project: string; path: string; change: ChangeJson }[];
}[];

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

/** `skilllib usage [--days N] --json` */
export type UsageJson = {
  usageDays: number;
  source: "Claude Code transcripts";
  skills: { skill: string; uses: number; lastUsed: string; projects: string[]; inLibrary: boolean }[];
  unusedLibrarySkills: string[];
};

/** `skilllib search --json` */
export type SearchJson = { name: string; source: string; skillId: string; installs: number }[];

/** `skilllib install --json` */
export type InstallJson = {
  name: string;
  source: string;
  status: "added" | "updated" | "unchanged" | "exists" | "skipped";
  reason?: string;
  /** The change in this repo, as `add` prints it: with `dirs`, and `personal` when the pin is yours. */
  project?: ChangeJson;
  /** Global folders written, when `--global`. */
  global?: string[];
  /** Signs of a malicious skill. The skill is `skipped` for them unless `--allow-risky`. */
  findings?: Finding[];
  /** With `--global --force`: where a global copy's edits went before it was replaced; `skilllib restore <name>` puts them back. */
  backedUp?: string;
}[];

/** `skilllib audit [name|folder...] [--all] --json`. It reads files and changes nothing. */
export type AuditJson = {
  /** Different skills checked. The same content in several places counts once. */
  checked: number;
  /** How to read the findings. */
  note: string;
  /** Only the skills with findings. */
  skills: {
    name: string;
    where: ("library" | "global" | "repo" | "folder")[];
    /** Where it came from, when that's known. */
    source?: string;
    paths: string[];
    findings: Finding[];
  }[];
  /** Folders that couldn't be opened, so they weren't checked. The command then exits 1. */
  unread?: string[];
};

/** `skilllib check --json`. Computed while the command runs. Nothing is stored. */
export type CheckJson = {
  days: number;
  repo: string | null;
  /** Rough tokens of names and descriptions. Global skills load in every repo; repo skills add to that here. */
  everyPrompt: { global: number; repo: number };
  /** How to read uses and everyPrompt. */
  note: string;
  /** The short report. The skill list is there if you need a name. */
  brief: string[];
  skills: {
    name: string;
    where: "global" | "repo";
    description: string;
    everyPrompt: number;
    uses: number;
    lastUsed?: string;
    projects?: string[];
    fresh: string;
    lever: "yours" | "plugin" | "built-in" | "claude.ai" | "system" | "skilllib" | "repo";
    via?: string;
    path: string;
    alsoInRepo?: boolean;
    keptGlobal?: boolean;
  }[];
};

/** `skilllib plugin off|on <id> --json`. One Claude Code install: the copy that loads in every repo, or the only per-repo install. */
export type PluginJson = {
  id: string;
  /** The state just set. */
  on: boolean;
  ok: boolean;
  message: string;
};

/** `skilllib agent-skill [install|remove] --json` */
export type AgentSkillJson = {
  state: AgentSkillState;
  /** Where it's installed (or would be). Not set after `remove`. */
  dirs?: string[];
  /** After `remove`: the folders it was removed from. */
  removed?: string[];
};

/** `skilllib help --json`: the help text. */
export type HelpJson = { help: string };

/** `skilllib --version --json`: the version, as a JSON string. */
export type VersionJson = string;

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

/** `skilllib restore [name] --json`: without a name, what can be put back; with one, what was. */
export type RestoreJson = {
  /** Newest first. `from` is where it was, as a label: "library (deleted)" or its folder. `movedAt`: an ISO time in UTC. */
  backups?: { name: string; kind: "trash" | "global-backup" | "tidy-backup" | "edit-backup" | "plugin"; from: string; movedAt: string }[];
  /** Copies moved out together come back together. */
  restored?: { name: string; to: string }[];
  /** Why a copy did not come back, when others did (the command exits 1). When none came back: `{"error"}`. */
  failed?: string[];
};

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
