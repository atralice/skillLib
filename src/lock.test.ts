import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
  tmp = realpathSync(mkdtempSync(join(tmpdir(), "skilllib-lock-")));
  process.env.HOME = tmp;
  process.env.USERPROFILE = tmp;
  process.env.SKILLLIB_HOME = join(tmp, ".skilllib");
  process.env.CLAUDE_CONFIG_DIR = join(tmp, ".claude");
  delete process.env.CODEX_HOME;
  setHarnesses(["claude-code", "codex"]);
  mkdirSync(join(tmp, "src", "alpha"), { recursive: true });
  writeFileSync(join(tmp, "src", "alpha", "SKILL.md"), "---\ndescription: d\n---\nbody\n");
  importSkill(join(tmp, "src", "alpha"));
  mkdirSync(join(tmp, "src", "beta"), { recursive: true });
  writeFileSync(join(tmp, "src", "beta", "SKILL.md"), "---\ndescription: d\n---\nother body\n");
  importSkill(join(tmp, "src", "beta"));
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
