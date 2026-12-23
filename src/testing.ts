import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

/** The CLI's source, for tests that start it themselves. */
export const CLI = join(import.meta.dir, "index.ts");

/** Runs the CLI from source in `cwd` (not a terminal, so bare `skilllib` is the piped overview). For tests only. */
export function cli(cwd: string, ...args: string[]) {
  return cliWith({}, cwd, ...args);
}

/** Like cli(), with more environment variables. */
export function cliWith(env: Record<string, string>, cwd: string, ...args: string[]) {
  const r = spawnSync(process.execPath, [CLI, ...args], { cwd, env: { ...process.env, ...env }, encoding: "utf-8" });
  return { code: r.status, out: r.stdout, err: r.stderr };
}

// Node reads the home folder from USERPROFILE on Windows, HOME elsewhere.
const real = { HOME: process.env.HOME, USERPROFILE: process.env.USERPROFILE };

/**
 * A new home folder for one test, so it never touches the real one. Returns its path. `state`: where skilllib keeps its
 * files in it. `linked`: the path as the OS gives it, which on macOS goes through a link (/var), as a user's can.
 */
export function tempHome(name: string, { state = ".skilllib", linked = false } = {}): string {
  const made = mkdtempSync(join(tmpdir(), `skilllib-${name}-`));
  const home = linked ? made : realpathSync(made);
  process.env.HOME = home;
  process.env.USERPROFILE = home;
  process.env.SKILLLIB_HOME = join(home, state);
  process.env.CLAUDE_CONFIG_DIR = join(home, ".claude");
  delete process.env.CODEX_HOME;
  return home;
}

/** Deletes it and puts the real home back. SKILLLIB_HOME stays on the deleted folder: code that runs late can't reach the real one. */
export function endTempHome(home: string) {
  rmSync(home, { recursive: true, force: true });
  for (const key of ["HOME", "USERPROFILE"] as const) {
    if (real[key] === undefined) delete process.env[key];
    else process.env[key] = real[key];
  }
  delete process.env.CLAUDE_CONFIG_DIR;
}
