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
