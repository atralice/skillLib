import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawnSync } from "node:child_process";
import { chmodSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readConfig, setHarnesses, setHidden } from "./config.js";
import { importSkill } from "./library.js";
import { usageWindowOf } from "./commands.js";
import { projectHere } from "./project.js";

let tmp: string;
const realHome = process.env.HOME;
// Node reads the home folder from USERPROFILE on Windows, HOME elsewhere.
const realProfile = process.env.USERPROFILE;

/** Runs the CLI from source in `cwd` (not a terminal, so bare `skilllib` is the piped overview). */
function cli(cwd: string, ...args: string[]) {
  const r = spawnSync(process.execPath, [join(import.meta.dir, "index.ts"), ...args], { cwd, env: { ...process.env }, encoding: "utf-8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

beforeEach(() => {
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "skilllib-commands-")));
  process.env.HOME = tmp;
  process.env.USERPROFILE = tmp;
  process.env.SKILLLIB_HOME = join(tmp, ".skilllib");
  process.env.CLAUDE_CONFIG_DIR = join(tmp, ".claude");
  delete process.env.CODEX_HOME;
  setHarnesses(["claude-code", "codex"]);
  mkdirSync(join(tmp, "src", "alpha"), { recursive: true });
  writeFileSync(join(tmp, "src", "alpha", "SKILL.md"), "---\ndescription: d\n---\nbody\n");
  importSkill(join(tmp, "src", "alpha"));
  // Global skills, which a project-less `add` would have landed next to.
  mkdirSync(join(tmp, ".claude", "skills", "mine"), { recursive: true });
  writeFileSync(join(tmp, ".claude", "skills", "mine", "SKILL.md"), "---\ndescription: d\n---\nbody\n");
});

afterEach(() => {
  rmSync(tmp, { recursive: true, force: true });
  process.env.HOME = realHome;
  if (realProfile === undefined) delete process.env.USERPROFILE;
  else process.env.USERPROFILE = realProfile;
  delete process.env.CLAUDE_CONFIG_DIR;
});

describe("commands that need a project", () => {
  test("$HOME through a symlink is still your home folder, even when it's a git repo (#51)", () => {
    const link = join(tmpdir(), `skilllib-home-link-${process.pid}-${Date.now()}`);
    symlinkSync(tmp, link, "junction");
    try {
      process.env.HOME = link;
      process.env.USERPROFILE = link;
      mkdirSync(join(tmp, ".git")); // a dotfiles repo
      const r = cli(tmp, "add", "alpha");
      expect(r.code).toBe(1);
      expect(r.err).toContain("Your home folder isn't a project");
      expect(existsSync(join(tmp, "skilllib.json"))).toBe(false);
    } finally {
      rmSync(link, { force: true, recursive: false });
    }
  });

  const needProject = [["status"], ["add", "alpha"], ["remove", "alpha"], ["sync"], ["update"], ["outdated"], ["link"], ["tidy"]];

  test("refuse outside a git repo, and write nothing", () => {
    const folder = join(tmp, "Downloads", "stuff");
    mkdirSync(folder, { recursive: true });
    expect(projectHere(folder)).toBeNull();
    for (const args of needProject) {
      const r = cli(folder, ...args);
      expect([args[0], r.code]).toEqual([args[0], 1]);
      expect(r.err).toContain("Not in a git repo");
    }
    expect(readdirSync(folder)).toEqual([]);
    expect(existsSync(join(tmp, "skilllib.json"))).toBe(false);
  });

  test("refuse in an agent's own folder, even a git repo, and say which", () => {
    mkdirSync(join(tmp, ".claude", ".git"), { recursive: true });
    const r = cli(join(tmp, ".claude"), "add", "alpha");
    expect(r.code).toBe(1);
    expect(r.err).toContain(`~/.claude is skilllib's or an agent's own folder, not a project`);
    expect(existsSync(join(tmp, ".claude", "skilllib.json"))).toBe(false);
  });

  test("refuse in your home folder, where skills would load in every repo", () => {
    expect(projectHere(tmp)).toBeNull();
    for (const args of needProject) {
      const r = cli(tmp, ...args);
      expect([args[0], r.code]).toEqual([args[0], 1]);
      expect(r.err).toContain("Your home folder isn't a project");
    }
    expect(existsSync(join(tmp, "skilllib.json"))).toBe(false);
    expect(existsSync(join(tmp, ".agents"))).toBe(false);
    expect(readdirSync(join(tmp, ".claude", "skills"))).toEqual(["mine"]);
  });

  test("a skilllib.json in your home folder doesn't make it a project, and the error names it", () => {
    writeFileSync(join(tmp, "skilllib.json"), '{ "skills": {} }\n');
    const folder = join(tmp, "notes");
    mkdirSync(folder);
    const r = cli(folder, "add", "alpha");
    expect(r.code).toBe(1);
    expect(r.err).toContain("~/skilllib.json makes it look like one");
    expect(existsSync(join(tmp, ".agents"))).toBe(false);
  });

  test("work in a repo, from any folder in it", () => {
    const repo = join(tmp, "code", "web");
    mkdirSync(join(repo, ".git"), { recursive: true });
    mkdirSync(join(repo, "src"));
    expect(projectHere(join(repo, "src"))).toBe(repo);
    expect(cli(join(repo, "src"), "add", "alpha").code).toBe(0);
    expect(existsSync(join(repo, "skilllib.json"))).toBe(true);
    const r = cli(repo, "status");
    expect(r.code).toBe(0);
    expect(r.out).toContain("alpha");
  });

  test("--all and --global don't need one", () => {
    expect(cli(tmp, "sync", "--all").code).toBe(0);
    expect(cli(tmp, "tidy", "--global", "--dry-run").code).toBe(0);
  });
});

describe("outside a project, reading still works", () => {
  test("status --json lists the global skills and no project skills", () => {
    for (const cwd of [tmp, join(tmp, ".claude")]) {
      const r = cli(cwd, "status", "--json");
      expect(r.code).toBe(0);
      const here = JSON.parse(r.out);
      expect(here.skills).toEqual([]);
      expect(here.global.flatMap((g: { skills: string[] }) => g.skills)).toContain("mine");
    }
  });

  test("piped `skilllib` says where to look instead of failing", () => {
    const r = cli(tmp);
    expect(r.code).toBe(0);
    expect(r.out).toContain("Not in a project");
  });
});

describe("paths are checked", () => {
  test("folders add refuses a folder that doesn't exist, and a file", () => {
    writeFileSync(join(tmp, "file.txt"), "");
    mkdirSync(join(tmp, "Projects"));
    const r = cli(tmp, "folders", "add", join(tmp, "Other"), join(tmp, "file.txt"), join(tmp, "Projects"));
    expect(r.code).toBe(1);
    expect(r.err).toContain("~/Other doesn't exist");
    expect(r.err).toContain("~/file.txt isn't a folder");
    expect(readConfig().roots).toEqual([join(tmp, "Projects")]);
  });

  test("unhide says when a path wasn't hidden", () => {
    const hidden = join(tmp, "Projects", "old");
    setHidden(hidden, true);
    const never = cli(tmp, "unhide", join(tmp, "Projects", "nope"));
    expect(never.code).toBe(1);
    expect(never.err).toContain("~/Projects/nope wasn't hidden");
    expect(never.err).toContain("~/Projects/old");
    expect(readConfig().hidden).toEqual([hidden]);

    const r = cli(tmp, "unhide", hidden);
    expect(r.code).toBe(0);
    expect(r.out).toContain("~/Projects/old is visible again");
    expect(readConfig().hidden).toEqual([]);
  });

  test("a failure is {\"error\"} on stdout with --json, and a stray word is an error, not ignored", () => {
    const never = cli(tmp, "unhide", join(tmp, "nowhere"), "--json");
    expect(never.code).toBe(1);
    expect(JSON.parse(never.out).error).toContain("wasn't hidden");
    const stray = cli(tmp, "status", "app2", "--json");
    expect(stray.code).toBe(1);
    expect(JSON.parse(stray.out).error).toBe("skilllib status doesn't take app2");
  });
});

describe("doctor", () => {
  test("a pinned skill your library doesn't have: said so, with no fix that does nothing", () => {
    const repo = join(tmp, "code", "web");
    mkdirSync(join(repo, ".git"), { recursive: true });
    writeFileSync(join(repo, "skilllib.json"), JSON.stringify({ skills: { "ghost-skill": { version: 1, hash: "abc" } } }));
    expect(cli(repo, "status").out).toContain("isn't in your library");

    const r = cli(repo, "doctor", "--fix");
    expect(r.code).toBe(0);
    expect(r.out).toContain("ghost-skill: pinned in web's skilllib.json, but not in your library");
    expect(r.out).toContain("your call: 1) Remove it from skilllib.json");
    expect(r.out).not.toContain("out of date");
    expect(r.out).not.toContain("updated");
  });
});

describe("apply and global move, for agents", () => {
  const web = () => {
    const repo = join(tmp, "code", "web");
    mkdirSync(join(repo, ".git"), { recursive: true });
    return repo;
  };

  test("apply runs an issue's only choice by its id, and the issue is gone", () => {
    const repo = web();
    writeFileSync(join(repo, "skilllib.json"), JSON.stringify({ skills: { "ghost-skill": { version: 1, hash: "abc" } } }));
    cli(repo, "status"); // remembers the project, as an agent's first status does
    const issue = JSON.parse(cli(repo, "doctor", "--json").out).find((i: { id: string }) => i.id.includes("ghost-skill"));
    expect(issue.choices).toEqual(["Remove it from skilllib.json"]);

    const r = cli(repo, "apply", issue.id, "1", "--json");
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toMatchObject({ id: issue.id, applied: "Remove it from skilllib.json", ok: true });
    expect(JSON.parse(cli(repo, "doctor", "--json").out).some((i: { id: string }) => i.id === issue.id)).toBe(false);
  });

  test("status --json gives each problem its id, and apply takes it in a repo skilllib hasn't seen yet", () => {
    const repo = web();
    writeFileSync(join(repo, "skilllib.json"), JSON.stringify({ skills: { "ghost-skill": { version: 1, hash: "abc" } } }));
    // Nothing has run in this repo yet, so only status's view of it knows this issue.
    const r = cli(repo, "apply", `unavailable:${repo}:ghost-skill`, "Remove it from skilllib.json", "--json");
    expect(r.code).toBe(0);
    expect(JSON.parse(r.out)).toMatchObject({ applied: "Remove it from skilllib.json", ok: true });

    const { issues } = JSON.parse(cli(repo, "status", "--json").out);
    for (const i of issues) expect(i.ids).toHaveLength(i.problems.length);
    expect(issues.flatMap((i: { ids: string[] }) => i.ids)).toContain("review:global");
    expect(issues.flatMap((i: { ids: string[] }) => i.ids).some((id: string) => id.includes("ghost-skill"))).toBe(false);
  });

  test("an issue whose choices differ here and across your repos is applied by label only", () => {
    // alpha is kept global and also installed in web and api: from web, status offers to remove web's copy, doctor both.
    mkdirSync(join(tmp, ".claude", "skills", "alpha"), { recursive: true });
    writeFileSync(join(tmp, ".claude", "skills", "alpha", "SKILL.md"), "---\ndescription: d\n---\nbody\n");
    // Codex loads the global copy too (through ~/.agents/skills): so the repo copies are extra for every agent.
    mkdirSync(join(tmp, ".agents", "skills"), { recursive: true });
    symlinkSync(join(tmp, ".claude", "skills", "alpha"), join(tmp, ".agents", "skills", "alpha"), "junction");
    const repo = web();
    const api = join(tmp, "code", "api");
    mkdirSync(join(api, ".git"), { recursive: true });
    for (const r of [repo, api]) expect(cli(r, "add", "alpha").code).toBe(0);
    cli(api, "status", "--json");
    cli(repo, "global", "keep", "alpha");
    const choicesOf = (out: string, id: string) =>
      (JSON.parse(out).issues ?? JSON.parse(out)).find((i: { id?: string; ids?: string[] }) => i.id === id || i.ids?.includes(id))?.choices;
    expect(choicesOf(cli(repo, "status", "--json").out, "twice:alpha")).toEqual(["Remove the copies in web"]);
    expect(choicesOf(cli(repo, "doctor", "--json").out, "twice:alpha")).toEqual(["Remove the copies in api, web"]);

    const byNumber = cli(repo, "apply", "twice:alpha", "1");
    expect(byNumber.code).toBe(1);
    expect(byNumber.err).toContain("pick one by label");
    expect(existsSync(join(repo, ".claude", "skills", "alpha"))).toBe(true);

    expect(cli(repo, "apply", "twice:alpha", "Remove the copies in web").code).toBe(0);
    expect(existsSync(join(repo, ".claude", "skills", "alpha"))).toBe(false);
    expect(existsSync(join(api, ".claude", "skills", "alpha"))).toBe(true);
  });

  test("apply says why when there's nothing it can do", () => {
    const repo = web();
    expect(cli(repo, "apply", "no-such-issue").err).toContain("No issue no-such-issue right now");
    // Unreviewed global skills are reported with no choice: global move or global keep decides them.
    const r = cli(repo, "apply", "review:global");
    expect(r.code).toBe(1);
    expect(r.err).toContain("nothing to apply");
    expect(r.err).toContain("skilllib global move");
  });

  test("global move: the skill goes into the library and the repo, and stops loading globally", () => {
    const repo = web();
    const r = cli(repo, "global", "move", "mine", "--to", repo, "--json");
    expect(r.code).toBe(0);
    const [move] = JSON.parse(r.out);
    expect(move).toMatchObject({ skill: "mine", moved: true, projects: [{ project: "web", path: repo, change: { name: "mine", action: "installed" } }] });
    expect(existsSync(join(tmp, ".claude", "skills", "mine"))).toBe(false);
    expect(existsSync(join(tmp, ".skilllib", "library", "mine"))).toBe(true);
    expect(existsSync(join(repo, ".claude", "skills", "mine", "SKILL.md"))).toBe(true);
    expect(cli(repo, "restore").out).toContain("mine");
  });

  test("global move into a repo that already has the same skill still moves it", () => {
    const repo = web();
    mkdirSync(join(repo, ".claude", "skills", "mine"), { recursive: true });
    writeFileSync(join(repo, ".claude", "skills", "mine", "SKILL.md"), "---\ndescription: d\n---\nbody\n");
    cli(repo, "status"); // remembers web, so --to can name it
    const [move] = JSON.parse(cli(repo, "global", "move", "mine", "--to", "web", "--to", repo, "--json").out);
    expect(move.moved).toBe(true);
    expect(move.projects).toHaveLength(1);
    expect(existsSync(join(tmp, ".claude", "skills", "mine"))).toBe(false);
  });

  test("global move moves every global copy of a skill, and only when they're the same", () => {
    const repo = web();
    mkdirSync(join(tmp, ".agents", "skills", "mine"), { recursive: true });
    writeFileSync(join(tmp, ".agents", "skills", "mine", "SKILL.md"), "---\ndescription: d\n---\nbody\n");
    const [move] = JSON.parse(cli(repo, "global", "move", "mine", "--to", repo, "--json").out);
    expect(move.moved).toBe(true);
    expect(existsSync(join(tmp, ".claude", "skills", "mine"))).toBe(false);
    expect(existsSync(join(tmp, ".agents", "skills", "mine"))).toBe(false);
  });

  test("global move leaves differing global copies alone", () => {
    const repo = web();
    mkdirSync(join(tmp, ".agents", "skills", "mine"), { recursive: true });
    writeFileSync(join(tmp, ".agents", "skills", "mine", "SKILL.md"), "---\ndescription: d\n---\nother\n");
    const r = cli(repo, "global", "move", "mine", "--to", repo, "--json");
    expect(r.code).toBe(1);
    expect(JSON.parse(r.out)[0]).toMatchObject({ skill: "mine", moved: false, reason: expect.stringContaining("copies of mine differ") });
    expect(existsSync(join(tmp, ".claude", "skills", "mine"))).toBe(true);
    expect(existsSync(join(repo, ".claude", "skills", "mine"))).toBe(false);
  });

  test("global move wants a repo's top folder, not a folder inside it", () => {
    const repo = web();
    mkdirSync(join(repo, "docs"));
    const r = cli(repo, "global", "move", "mine", "--to", "./docs");
    expect(r.code).toBe(1);
    expect(r.err).toContain("is inside");
    expect(existsSync(join(tmp, ".claude", "skills", "mine"))).toBe(true);
  });

  test("global move refuses names that aren't your global skills, and needs --to", () => {
    const repo = web();
    expect(cli(repo, "global", "move", "nope", "--to", repo).err).toContain("Not one of your global skills: nope");
    expect(cli(repo, "global", "move", "mine").err).toContain("Usage: skilllib global move");
    // --to never takes a flag as a repo
    const r = cli(repo, "global", "move", "mine", "--to", "--json");
    expect(r.code).toBe(1);
    expect(r.err).toContain("--to");
    expect(existsSync(join(tmp, ".claude", "skills", "mine"))).toBe(true);
  });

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
});

describe("for agents: flags, errors and exit codes", () => {
  const repo = () => {
    const r = join(tmp, "code", "web");
    mkdirSync(join(r, ".git"), { recursive: true });
    return r;
  };

  test("a misspelled flag is an error, and with --json the error is the JSON line", () => {
    const r = cli(repo(), "link", "--allow-traked", "--json");
    expect(r.code).toBe(1);
    expect(JSON.parse(r.out).error).toContain("--allow-traked");
  });

  test("a failing command with --json prints {error} on stdout", () => {
    const r = cli(repo(), "show", "nope", "--json");
    expect(r.code).toBe(1);
    expect(JSON.parse(r.out)).toEqual({ error: "nope is not in the library" });
    expect(JSON.parse(cli(repo(), "frobnicate", "--json").out).error).toContain("Unknown command: frobnicate");
  });

  test("sync takes no skill names, and install refuses a folder that isn't there", () => {
    const web = repo();
    const sync = cli(web, "sync", "alpha");
    expect(sync.code).toBe(1);
    expect(sync.err).toContain("sync takes no skill names");
    const missing = cli(web, "install", "./no-such-skill");
    expect(missing.code).toBe(1);
    expect(missing.err).toContain("doesn't exist");
    expect(existsSync(join(web, ".claude", "skills", "alpha"))).toBe(false);
  });

  test("import exits 1 when it skips a folder", () => {
    mkdirSync(join(tmp, "not-a-skill"));
    const r = cli(tmp, "import", join(tmp, "not-a-skill"), "--json");
    expect(r.code).toBe(1);
    expect(JSON.parse(r.out)).toEqual([{ path: join(tmp, "not-a-skill"), status: "no SKILL.md" }]);
  });
});

describe("round 2: what agents rely on", () => {
  // A repo that commits .claude/skills: with Claude Code and Codex, a skill's real copy goes in
  // .agents/skills and Claude Code needs a link in .claude/skills.
  const tracked = () => {
    const r = join(tmp, "code", "eta");
    mkdirSync(join(r, ".claude", "skills", "team"), { recursive: true });
    writeFileSync(join(r, ".claude", "skills", "team", "SKILL.md"), "---\ndescription: d\n---\nbody\n");
    writeFileSync(join(r, "skilllib.json"), '{ "skills": {} }\n');
    const git = (...args: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: r });
    git("init", "-q");
    git("add", ".");
    git("commit", "-qm", "team skill");
    return r;
  };

  test("global move into a repo that commits the skills folder still links it, kept out of git", () => {
    const repo = tracked();
    const r = cli(repo, "global", "move", "mine", "--to", repo, "--json");
    expect(r.code).toBe(0);
    const [move] = JSON.parse(r.out);
    expect(move.moved).toBe(true);
    expect(move.projects[0].change.personal).toBe(true);
    expect(existsSync(join(tmp, ".claude", "skills", "mine"))).toBe(false);
    expect(existsSync(join(repo, ".claude", "skills", "mine"))).toBe(true);
  });

  test("add --shared exits 1 when git kept a link out", () => {
    const r = cli(tracked(), "add", "alpha", "--shared", "--json");
    expect(r.code).toBe(1);
    // The real copy (.agents/skills) isn't committed, so a link in the committed .claude/skills would break for teammates.
    expect(JSON.parse(r.out)[0].uncommitted).toEqual([".claude/skills"]);
  });

  test("flags may come before the command, and --days must be a number of days", () => {
    const web = join(tmp, "code", "web");
    mkdirSync(join(web, ".git"), { recursive: true });
    expect(JSON.parse(cli(web, "--json", "status").out).project).toContain("web");
    const bad = cli(web, "usage", "--days", "abc", "--json");
    expect(bad.code).toBe(1);
    expect(JSON.parse(bad.out).error).toContain("--days takes a whole number");
    expect(JSON.parse(cli(web, "--version", "--json").out)).toBeString();
  });

  test("importing from a clone adds to the library and leaves the clone alone", () => {
    const clone = join(tmp, "clone");
    mkdirSync(join(clone, ".git"), { recursive: true });
    mkdirSync(join(clone, ".claude", "skills", "baz"), { recursive: true });
    writeFileSync(join(clone, ".claude", "skills", "baz", "SKILL.md"), "---\ndescription: d\n---\nbaz\n");
    expect(cli(tmp, "import", join(clone, ".claude", "skills", "baz"), "--json").code).toBe(0);
    expect(existsSync(join(tmp, ".skilllib", "library", "baz", "SKILL.md"))).toBe(true);
    expect(existsSync(join(clone, "skilllib.json"))).toBe(false);
    expect(existsSync(join(clone, ".agents"))).toBe(false);
  });

  test("restore brings back every copy moved out together", () => {
    mkdirSync(join(tmp, ".agents", "skills", "mine"), { recursive: true });
    writeFileSync(join(tmp, ".agents", "skills", "mine", "SKILL.md"), "---\ndescription: d\n---\nbody\n");
    const web = join(tmp, "code", "web");
    mkdirSync(join(web, ".git"), { recursive: true });
    expect(cli(web, "global", "move", "mine", "--to", web).code).toBe(0);
    expect(cli(web, "restore", "mine").code).toBe(0);
    expect(existsSync(join(tmp, ".claude", "skills", "mine", "SKILL.md"))).toBe(true);
    expect(existsSync(join(tmp, ".agents", "skills", "mine", "SKILL.md"))).toBe(true);
  });

  test("restore where something is already back: exit 1, the JSON says what came back and what didn't, and what's there stays", () => {
    mkdirSync(join(tmp, ".agents", "skills", "mine"), { recursive: true });
    writeFileSync(join(tmp, ".agents", "skills", "mine", "SKILL.md"), "---\ndescription: d\n---\nbody\n");
    const web = join(tmp, "code", "web");
    mkdirSync(join(web, ".git"), { recursive: true });
    expect(cli(web, "global", "move", "mine", "--to", web).code).toBe(0);
    mkdirSync(join(tmp, ".agents", "skills", "mine"), { recursive: true });
    writeFileSync(join(tmp, ".agents", "skills", "mine", "SKILL.md"), "new\n");
    const r = cli(web, "restore", "mine", "--json");
    expect(r.code).toBe(1);
    // The link for Claude Code came back; the real copy's place is taken.
    expect(JSON.parse(r.out)).toEqual({ restored: [{ name: "mine", to: join(tmp, ".claude", "skills", "mine") }], failed: ["mine already exists there"] });
    expect(readFileSync(join(tmp, ".agents", "skills", "mine", "SKILL.md"), "utf-8")).toBe("new\n");
  });
});

describe("round 3: a flag a command doesn't use is an error", () => {
  test("add --dry-run doesn't add; status --days=7 still works", () => {
    const web = join(tmp, "code", "web");
    mkdirSync(join(web, ".git"), { recursive: true });
    const r = cli(web, "add", "alpha", "--dry-run", "--json");
    expect(r.code).toBe(1);
    expect(JSON.parse(r.out).error).toBe("skilllib add doesn't take --dry-run");
    expect(existsSync(join(web, ".agents", "skills", "alpha"))).toBe(false);
    expect(cli(web, "status", "--days=7", "--json").code).toBe(0);
  });
});

describe("round 4", () => {
  const repo = (name: string) => {
    const r = join(tmp, "code", name);
    mkdirSync(join(r, ".git"), { recursive: true });
    return r;
  };

  test("one skilllib.json with conflict markers is an issue for that repo, not the end of doctor or projects", () => {
    const bad = repo("bad");
    const good = repo("good");
    writeFileSync(join(bad, "skilllib.json"), "<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> other\n");
    expect(cli(good, "add", "alpha").code).toBe(0);
    cli(tmp, "scan", join(tmp, "code"));
    const doctor = JSON.parse(cli(good, "doctor", "--json").out);
    expect(doctor.find((i: { id: string }) => i.id === `manifest:${bad}`)?.severity).toBe("problem");
    const projects = cli(good, "projects", "--json");
    expect(projects.code).toBe(1);
    expect(JSON.parse(projects.out).map((p: { name: string }) => p.name)).toEqual(["good"]);
    expect(projects.err).toContain("isn't valid JSON");
  });

  test("list and show keep working in every repo while another repo's skilllib.json is broken", () => {
    const bad = repo("bad");
    const good = repo("good");
    cli(tmp, "scan", join(tmp, "code"));
    writeFileSync(join(bad, "skilllib.json"), "<<<<<<< HEAD\n{}\n=======\n{}\n>>>>>>> other\n");
    expect(cli(good, "list", "--json").code).toBe(0);
    expect(cli(good, "list").code).toBe(0);
    expect(JSON.parse(cli(good, "show", "alpha", "--json").out).name).toBe("alpha");
  });

  test("add --force never replaces a copy the repo commits", () => {
    const web = repo("web");
    mkdirSync(join(web, ".claude", "skills", "alpha"), { recursive: true });
    writeFileSync(join(web, ".claude", "skills", "alpha", "SKILL.md"), "---\ndescription: d\n---\nthe team's\n");
    const git = (...args: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: web });
    git("init", "-q");
    git("add", ".");
    git("commit", "-qm", "team");
    const r = cli(web, "add", "alpha", "--force", "--json");
    expect(r.code).toBe(1);
    expect(JSON.parse(r.out)[0].reason).toContain("the repo's own (committed)");
    expect(readFileSync(join(web, ".claude", "skills", "alpha", "SKILL.md"), "utf-8")).toContain("the team's");
  });

  test("add never takes over a committed team copy, even one identical to the library's", () => {
    const web = repo("web2");
    mkdirSync(join(web, ".claude", "skills", "alpha"), { recursive: true });
    writeFileSync(join(web, ".claude", "skills", "alpha", "SKILL.md"), "---\ndescription: d\n---\nbody\n"); // = library alpha
    const git = (...args: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: web });
    git("init", "-q");
    git("add", ".");
    git("commit", "-qm", "team");
    const r = cli(web, "add", "alpha", "--json");
    expect(r.code).toBe(1);
    expect(JSON.parse(r.out)[0].reason).toContain("the repo's own (committed)");
    expect(existsSync(join(web, "skilllib.json"))).toBe(false);
  });

  test("global lists only global skills one of your agents loads", () => {
    mkdirSync(join(tmp, ".grok", "skills", "grok-only"), { recursive: true }); // claude-code + codex don't read ~/.grok
    writeFileSync(join(tmp, ".grok", "skills", "grok-only", "SKILL.md"), "---\ndescription: d\n---\nbody\n");
    expect(cli(tmp, "global").out).not.toContain("grok-only");
  });

  test("list takes --days", () => {
    expect(cli(repo("web"), "list", "--days", "7", "--json").code).toBe(0);
  });
});

describe("what the plain commands say", () => {
  const skill = (dir: string) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "SKILL.md"), "---\ndescription: d\n---\nbody\n");
  };
  const repo = (path: string) => (mkdirSync(join(path, ".git"), { recursive: true }), path);

  test("global counts a skill in two global folders once", () => {
    skill(join(tmp, ".agents", "skills", "mine"));
    const r = cli(tmp, "global");
    expect(r.out.split("\n").filter((l) => l.includes(" mine ")).length).toBe(2);
    expect(r.out).toContain("1 not reviewed");
  });

  test("scan finds skills in every agent's folder, and a monorepo's packages", () => {
    const web = repo(join(tmp, "Projects", "web"));
    skill(join(web, ".codex", "skills", "codex-one"));
    skill(join(web, ".cursor", "skills", "cursor-one"));
    skill(join(repo(join(tmp, "Projects", "mono")), "packages", "api", ".claude", "skills", "nested-one"));
    repo(join(tmp, "Projects", "empty"));
    const r = cli(tmp, "scan", join(tmp, "Projects"));
    expect(r.out).toContain("3 projects, 2 with skills");
    for (const name of ["codex-one", "cursor-one", "nested-one"]) expect(r.out).toContain(name);
    expect(r.out).not.toContain("Sources");
  });

  test("status says which agents load each skill, and what else loads here, even in an empty repo", () => {
    const web = repo(join(tmp, "web"));
    skill(join(web, ".agents", "skills", "team"));
    const r = cli(web, "status");
    expect(r.out).toMatch(/team\s+.*\s+Codex\s/);
    expect(r.out).toContain("1 global skill also loads here");
    const empty = cli(repo(join(tmp, "empty")), "status");
    expect(empty.out).toContain("No skills in this project yet");
    expect(empty.out).toContain("1 global skill also loads here");
  });

  test("status calls a copy git tracks the team's, wherever it lives", () => {
    const web = join(tmp, "web");
    skill(join(web, ".claude", "skills", "team"));
    skill(join(web, ".claude", "skills", "scratch"));
    mkdirSync(join(web, ".claude", "skills", "alpha"), { recursive: true });
    writeFileSync(join(web, ".claude", "skills", "alpha", "SKILL.md"), "---\ndescription: d\n---\nbody\n");
    const git = (...args: string[]) => spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], { cwd: web });
    git("init", "-q");
    git("add", ".claude/skills/team", ".claude/skills/alpha");
    git("commit", "-qm", "skills");
    const r = cli(web, "status");
    expect(r.out).toMatch(/alpha\s+repo skill, in library/);
    expect(r.out).toMatch(/team\s+repo skill\s/);
    expect(r.out).toMatch(/scratch\s+local only/);
  });

  test("sync --all doesn't claim a repo without skilllib.json matches it", () => {
    cli(repo(join(tmp, "web")), "status");
    const r = cli(tmp, "sync", "--all");
    expect(r.out).toContain("No skilllib.json or personal pins: nothing to sync");
    expect(r.out).not.toContain("match what's pinned");
  });
});

test("paths under $HOME show as ~ even when $HOME has a trailing slash and goes through a symlink (#51)", () => {
  const link = join(tmpdir(), `skilllib-home-link-${process.pid}-${Date.now()}`);
  symlinkSync(tmp, link, "junction");
  try {
    mkdirSync(join(tmp, ".agents", "skills", "theirs"), { recursive: true });
    writeFileSync(join(tmp, ".agents", "skills", "theirs", "SKILL.md"), "---\ndescription: d\n---\nbody\n");
    process.env.HOME = `${link}/`;
    process.env.USERPROFILE = `${link}/`;
    expect(cli(tmp, "global").out).toContain("~/.agents/skills/theirs");
  } finally {
    rmSync(link, { force: true, recursive: false });
  }
});

test("a repo reached through a symlinked folder is one project, under the path you know (#52)", () => {
  const real = join(tmp, "drive", "Projects");
  mkdirSync(join(real, "web", ".git"), { recursive: true });
  const link = join(tmp, "Projects");
  symlinkSync(real, link, "junction");
  writeFileSync(join(tmp, ".skilllib", "projects.json"), JSON.stringify([join(real, "web"), join(link, "web")]));
  const projects = JSON.parse(cli(tmp, "projects", "--json").out) as { name: string; path: string }[];
  expect(projects.map((p) => [p.name, p.path])).toEqual([["web", join(link, "web")]]);
});

test("agent worktrees under .claude/worktrees aren't projects of their own, even ones remembered before", () => {
  const repo = join(tmp, "Projects", "web");
  const stale = join(repo, ".claude", "worktrees", "old");
  const fresh = join(repo, ".claude", "worktrees", "new");
  mkdirSync(join(repo, ".git"), { recursive: true });
  for (const wt of [stale, fresh]) {
    mkdirSync(join(wt, ".claude", "skills", "local"), { recursive: true });
    writeFileSync(join(wt, ".git"), `gitdir: ${join(repo, ".git", "worktrees", "x")}\n`);
    writeFileSync(join(wt, ".claude", "skills", "local", "SKILL.md"), "---\ndescription: d\n---\nbody\n");
  }
  writeFileSync(join(tmp, ".skilllib", "projects.json"), JSON.stringify([repo, stale]));
  // Commands still work inside a worktree; it just isn't remembered.
  expect(cli(fresh, "add", "alpha").code).toBe(0);
  expect(existsSync(join(fresh, "skilllib.json"))).toBe(true);
  const projects = JSON.parse(cli(tmp, "projects", "--json").out) as { path: string }[];
  expect(projects.map((p) => p.path)).toEqual([repo]);
  expect(cli(tmp, "doctor", "--json").out).not.toContain("worktrees");
});

test("one global folder reached by two paths is one folder: listed once, never tidied into a link to itself (#54)", () => {
  const link = join(tmpdir(), `skilllib-home-link-${process.pid}-${Date.now()}`);
  symlinkSync(tmp, link, "junction");
  try {
    // Claude Code reads CLAUDE_CONFIG_DIR (the real path); Cursor reads ~/.claude through the symlinked $HOME.
    setHarnesses(["claude-code", "cursor"]);
    process.env.HOME = link;
    process.env.USERPROFILE = link;
    const listed = cli(tmp, "global").out.split("\n").filter((l) => l.includes(" mine "));
    expect(listed.length).toBe(1);
    const tidy = cli(tmp, "tidy", "--global");
    expect(tidy.out).toContain("nothing to tidy");
    expect(lstatSync(join(tmp, ".claude", "skills", "mine")).isSymbolicLink()).toBe(false);
  } finally {
    rmSync(link, { force: true, recursive: false });
  }
});

test("--allow-tracked is for that command only: nothing is remembered", () => {
  const web = join(tmp, "code", "flagged");
  mkdirSync(join(web, ".git"), { recursive: true });
  cli(web, "add", "alpha", "--allow-tracked");
  expect(readConfig().allowTracked ?? []).toEqual([]);
});

describe("plugin off and on", () => {
  const savedPath = process.env.PATH;

  function install(id: string, entries: { scope: string; projectPath?: string }[]) {
    const [name, marketplace] = id.split("@");
    const root = join(tmp, ".claude", "plugins", "marketplaces", marketplace!, "plugins", name!);
    mkdirSync(join(root, "skills", "alpha"), { recursive: true });
    writeFileSync(join(root, "skills", "alpha", "SKILL.md"), "---\ndescription: d\n---\nx\n");
    mkdirSync(join(tmp, ".claude", "plugins"), { recursive: true });
    const plugins = existsSync(join(tmp, ".claude", "plugins", "installed_plugins.json"))
      ? (JSON.parse(readFileSync(join(tmp, ".claude", "plugins", "installed_plugins.json"), "utf-8")) as { plugins: Record<string, unknown[]> }).plugins
      : {};
    plugins[id] = entries.map((e) => ({ ...e, installPath: root }));
    writeFileSync(join(tmp, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ plugins }));
  }

  beforeEach(() => {
    process.env.PATH = join(tmp, "no-claude");
  });

  afterEach(() => {
    process.env.PATH = savedPath;
  });

  test("off writes the Claude Code switch, and on puts it back from the name alone", () => {
    install("pt@mk", [{ scope: "user" }]);
    writeFileSync(join(tmp, ".claude", "settings.json"), JSON.stringify({ model: "opus", enabledPlugins: { "pt@mk": true } }));
    const off = cli(tmp, "plugin", "off", "pt@mk");
    expect(off.code).toBe(0);
    expect(off.out).toContain("pt@mk is off");
    expect(JSON.parse(readFileSync(join(tmp, ".claude", "settings.json"), "utf-8"))).toEqual({ model: "opus", enabledPlugins: { "pt@mk": false } });
    const on = cli(tmp, "--json", "plugin", "on", "pt");
    expect(on.code).toBe(0);
    expect(JSON.parse(on.out)).toMatchObject({ id: "pt@mk", on: true, ok: true });
    expect(JSON.parse(readFileSync(join(tmp, ".claude", "settings.json"), "utf-8")).enabledPlugins["pt@mk"]).toBe(true);
  });

  test("a per-repo install stays on", () => {
    const web = join(tmp, "web");
    install("pt@mk", [{ scope: "user" }, { scope: "project", projectPath: web }]);
    writeFileSync(join(tmp, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { "pt@mk": true } }));
    mkdirSync(join(web, ".claude"), { recursive: true });
    writeFileSync(join(web, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { "pt@mk": true } }));
    const off = cli(tmp, "plugin", "off", "pt@mk");
    expect(off.code).toBe(0);
    expect(off.out).toContain("Still on in web (project)");
    expect(JSON.parse(readFileSync(join(tmp, ".claude", "settings.json"), "utf-8")).enabledPlugins["pt@mk"]).toBe(false);
    expect(JSON.parse(readFileSync(join(web, ".claude", "settings.json"), "utf-8")).enabledPlugins["pt@mk"]).toBe(true);
  });

  test("an unknown id and a Cursor plugin are refused", () => {
    expect(cli(tmp, "plugin", "off", "nope@mk").err).toContain("No Claude Code plugin nope@mk");
    const root = join(tmp, ".cursor", "plugins", "cache", "mk", "tools", "1.0.0", "skills", "alpha");
    mkdirSync(root, { recursive: true });
    writeFileSync(join(root, "SKILL.md"), "---\ndescription: d\n---\nx\n");
    const cursor = cli(tmp, "plugin", "off", "tools@mk");
    expect(cursor.code).toBe(1);
    expect(cursor.err).toContain("Cursor");
  });
});

test("an unused issue's id carries a --days that isn't the usual, and apply reads it back", () => {
  expect(usageWindowOf("unused@90:/code/web", 30)).toBe(90);
  expect(usageWindowOf("plugin-unused@7:/code/web:tools@acme", 30)).toBe(7);
  expect(usageWindowOf("unused@90:library", 30)).toBe(90);
  // The usual window isn't written, so these ids are as they always were.
  expect(usageWindowOf("unused:/code/web", 30)).toBe(30);
  expect(usageWindowOf("tidy:/code/web", 45)).toBe(45);
});

test("help --json is one line of JSON", () => {
  const r = cli(tmp, "help", "--json");
  expect(r.code).toBe(0);
  expect(r.out.trim().split("\n")).toHaveLength(1);
  expect(JSON.parse(r.out).help).toContain("skilllib install");
});

// A read-only folder can't be made on Windows this way, and root can write anywhere.
test.skipIf(process.platform === "win32" || process.getuid?.() === 0)("add --json in a sandbox that can't write ~/.skilllib still prints one result and exits 0", () => {
  const repo = join(tmp, "code", "web");
  mkdirSync(join(repo, ".git"), { recursive: true });
  const home = join(tmp, ".skilllib");
  chmodSync(home, 0o555);
  try {
    const r = cli(repo, "add", "alpha", "--json");
    expect(r.out.trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(r.out)[0]).toMatchObject({ name: "alpha", action: "installed" });
    expect(r.code).toBe(0);
  } finally {
    chmodSync(home, 0o755);
  }
});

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

test("restore --json lists what can be put back, and then says where it put it", () => {
  const repo = join(tmp, "code", "web");
  mkdirSync(join(repo, ".git"), { recursive: true });
  // Moving the global skill into the repo leaves its global copy in the backups.
  expect(cli(repo, "global", "move", "mine", "--to", repo).code).toBe(0);
  const listed = JSON.parse(cli(repo, "restore", "--json").out);
  expect(listed.backups).toEqual([expect.objectContaining({ name: "mine", kind: "global-backup", from: "~/.claude/skills" })]);
  // An ISO time in UTC, to the millisecond: an agent can sort it and knows its zone.
  expect(listed.backups[0].movedAt).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/);
  expect(Math.abs(Date.now() - Date.parse(listed.backups[0].movedAt))).toBeLessThan(60_000);

  const r = cli(repo, "restore", "mine", "--json");
  expect(r.code).toBe(0);
  expect(JSON.parse(r.out)).toEqual({ restored: [{ name: "mine", to: join(tmp, ".claude", "skills", "mine") }] });
  expect(JSON.parse(cli(repo, "restore", "--json").out)).toEqual({ backups: [] });
});

test.skipIf(process.platform === "win32")("restore --json of copies moved together says which came back when one could not, and exits 1", () => {
  const repo = join(tmp, "code", "web");
  mkdirSync(join(repo, ".git"), { recursive: true });
  // A global skill with a link for Codex: moving it out backs up both, as one move.
  mkdirSync(join(tmp, ".claude", "skills", "pair"), { recursive: true });
  writeFileSync(join(tmp, ".claude", "skills", "pair", "SKILL.md"), "---\ndescription: d\n---\nbody\n");
  mkdirSync(join(tmp, ".agents", "skills"), { recursive: true });
  symlinkSync(join(tmp, ".claude", "skills", "pair"), join(tmp, ".agents", "skills", "pair"));
  expect(cli(repo, "global", "move", "pair", "--to", repo).code).toBe(0);
  // Something else takes the place of the link before the restore.
  mkdirSync(join(tmp, ".agents", "skills", "pair"), { recursive: true });

  const r = cli(repo, "restore", "pair", "--json");
  expect(r.code).toBe(1);
  expect(r.out.trim().split("\n")).toHaveLength(1);
  const out = JSON.parse(r.out);
  expect(out.restored).toEqual([{ name: "pair", to: join(tmp, ".claude", "skills", "pair") }]);
  expect(out.failed).toHaveLength(1);
  expect(out.failed[0]).toContain("already exists");
  expect(existsSync(join(tmp, ".claude", "skills", "pair", "SKILL.md"))).toBe(true);
});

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
