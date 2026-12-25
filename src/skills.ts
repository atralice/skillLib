import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync } from "node:fs";
import { basename, dirname, join, relative, sep } from "node:path";
import { parse as parseYaml } from "yaml";

const IGNORED = new Set([".DS_Store", ".git"]);

/**
 * A folder that "node_modules" in an import opens. Disks on a Mac and on Windows ignore case, and a Mac also
 * reads "ſ" as "s", so the name is compared in upper case, which folds both.
 */
export const isNodeModules = (name: string) => name.toUpperCase() === "NODE_MODULES";

/** What isn't part of a skill: left out of its copies and its hash. */
const isLeftOut = (name: string) => IGNORED.has(name) || isNodeModules(name);

export type SkillInfo = { name: string; description: string };

/** The text of a file, or null: for a folder, a device or a pipe (whose read can last forever), and one it may not read. */
export function readIfFile(path: string): string | null {
  try {
    return statSync(path).isFile() ? readFileSync(path, "utf-8") : null;
  } catch {
    return null;
  }
}

/** Name and description from SKILL.md frontmatter, falling back to the folder name. */
export function readSkillInfo(dir: string): SkillInfo {
  const fallback = { name: basename(dir), description: "" };
  const text = readIfFile(join(dir, "SKILL.md"));
  // A byte-order mark (Notepad) before the frontmatter isn't content.
  const match = text?.replace(/^\uFEFF/, "").match(/^---\r?\n([\s\S]*?)\r?\n---/);
  if (!match) return fallback;
  try {
    const fm = parseYaml(match[1]!) as { name?: unknown; description?: unknown } | null;
    return {
      name: typeof fm?.name === "string" && fm.name ? fm.name : fallback.name,
      description: typeof fm?.description === "string" ? fm.description.trim() : "",
    };
  } catch {
    // Not valid YAML (an unquoted ": " in a description, often): read the two lines the way agents do.
    const line = (key: string) => match[1]!.match(new RegExp(`^${key}:[ \t]*(.*)$`, "m"))?.[1]?.trim().replace(/^(["'])(.*)\1$/, "$2") ?? "";
    return { name: line("name") || fallback.name, description: line("description") };
  }
}

/** Whether it has a SKILL.md that can be read: isSkillDir also says yes to a pipe or a folder with that name. */
export const hasSkillMd = (dir: string) => readIfFile(join(dir, "SKILL.md")) !== null;

export function isSkillDir(dir: string): boolean {
  return existsSync(join(dir, "SKILL.md"));
}

type Entry = { path: string; kind: "folder" } | { path: string; kind: "file" } | { path: string; kind: "link"; to: string };

/**
 * What is in a skill, links followed: the hash and the copy both go by this, so they agree. Each folder is read once.
 * A second link to it stays a link: read again, a few links that double at each level would fill the disk.
 * Left out: a link to a folder it is in (`self -> .`), which has no end. A link to one the skill is in, however it gets
 * there: auditSkill passes over it too, and a copy must hold nothing that the check didn't read. A link to nothing or to
 * itself. A device or a pipe, whose read can last forever.
 */
function entriesOf(dir: string, seen = new Map<string, string>(), top = realpathSync(dir)): Entry[] {
  const real = realpathSync(dir);
  seen.set(real, dir);
  // Sorted: which of two links is read first must not depend on the disk.
  return readdirSync(dir)
    .filter((name) => !isLeftOut(name))
    .sort()
    .flatMap((name): Entry[] => {
      const path = join(dir, name);
      const st = statOf(path);
      if (st?.isFile()) return [{ path, kind: "file" }];
      if (!st?.isDirectory()) return [];
      const target = realpathSync(path);
      const first = seen.get(target);
      if (isInside(top, target) || isInside(real, target) || (first && isInside(path, first))) return [];
      return first ? [{ path, kind: "link", to: first }] : [{ path, kind: "folder" }, ...entriesOf(path, seen, top)];
    });
}

/** How many files a skill has. Not readdirSync's `recursive`: it goes through links, which can double at each level. */
export const fileCount = (dir: string) => entriesOf(dir).filter((e) => e.kind === "file").length;

/** What a path leads to, or undefined for a link to nothing or to itself. */
function statOf(path: string) {
  try {
    return statSync(path, { throwIfNoEntry: false });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ELOOP") return undefined;
    throw err;
  }
}

/** Whether `path` is `dir` or in it. */
export const isInside = (path: string, dir: string) => path === dir || path.startsWith(dir.endsWith(sep) ? dir : dir + sep);

/**
 * Content hash of a skill folder: covers every file's path and bytes, so it
 * changes on any edit, addition, or deletion. Null if the folder is missing (or a file is where it goes).
 */
export function treeHash(dir: string): string | null {
  if (!isDir(dir)) return null;
  const hash = createHash("sha256");
  const inDir = (path: string) => relative(dir, path).split(sep).join("/");
  const entries = entriesOf(dir)
    .filter((e) => e.kind !== "folder")
    .map((e) => ({ path: inDir(e.path), link: e.kind === "link" ? `link to ${inDir(e.to)}` : null, full: e.path }))
    // A fixed locale: hashes are shared in skilllib.json, so they mustn't depend on the machine's language.
    .sort((a, b) => a.path.localeCompare(b.path, "en"));
  for (const e of entries) {
    hash.update(e.path).update("\0").update(createHash("sha256").update(e.link ?? readFileSync(e.full)).digest("hex")).update("\n");
  }
  return hash.digest("hex").slice(0, 16);
}

/** The folder that copySkill fills first. One is left behind when the process is stopped, and it's not a skill. */
const COPY_IN_PROGRESS = /^\..+\.\d+\.tmp$/;

/**
 * Replaces `to` with a real copy of `from`. Links out of it are followed so the copy
 * never points back at the original: many global skills are symlinks into
 * ~/.agents/skills, and editing a copy must not edit the source. `to` changes only once the copy is complete.
 */
export function copySkill(from: string, to: string) {
  const source = realpathSync(from);
  const entries = entriesOf(source);
  // Next to it, so it can be renamed. With a dot: agents pass over it.
  const made = join(dirname(to), `.${basename(to)}.${process.pid}.tmp`);
  const dest = (path: string) => join(made, relative(source, path));
  // A private folder stays private, and the owner can always write to a copy.
  const modeOf = (path: string) => (statSync(path).mode & 0o777) | 0o700;
  try {
    mkdirSync(dirname(to), { recursive: true });
    rmSync(made, { recursive: true, force: true }); // left by a stopped process that had this one's number
    mkdirSync(made, { mode: modeOf(source) });
    for (const e of entries) {
      if (e.kind === "folder") mkdirSync(dest(e.path), { mode: modeOf(e.path) });
      else if (e.kind === "file") copyFileSync(e.path, dest(e.path));
      else symlinkSync(relative(dirname(e.path), e.to), dest(e.path), "dir");
    }
    rmSync(to, { recursive: true, force: true });
    renameSync(made, to);
  } finally {
    rmSync(made, { recursive: true, force: true });
  }
}

/** A folder (not a file someone left where a skills folder goes). */
export function isDir(path: string): boolean {
  try {
    return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
  } catch {
    return false; // a file above it in the path (Bun throws ENOTDIR here; Node returns undefined)
  }
}

/** Skill folders directly inside `dir` (folders containing SKILL.md). */
export function skillDirsIn(dir: string): string[] {
  if (!isDir(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((d) => (d.isDirectory() || d.isSymbolicLink()) && !COPY_IN_PROGRESS.test(d.name) && isSkillDir(join(dir, d.name)))
    .map((d) => join(dir, d.name))
    .sort();
}
