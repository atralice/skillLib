import { spawnSync } from "node:child_process";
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
