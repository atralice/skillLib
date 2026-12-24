import { execFileSync } from "node:child_process";
import { createWriteStream, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join, relative, resolve, sep } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { auditSkill, riskSaid, type Finding } from "./audit.js";
import { enabledHarnesses, setKeepGlobal } from "./config.js";
import { globalInstallDirs } from "./harnesses.js";
import { addSkill, entryExists, importSkill, isLink, linkDir, stash, type Change } from "./library.js";
import { realpathOrNull, userHome } from "./paths.js";
import { projectHere } from "./project.js";
import { isDir, isSkillDir, readSkillInfo, treeHash, copySkill } from "./skills.js";
import { recordOrigin } from "./sources.js";
import { latestVersion, versionDir, versionForHash } from "./versions.js";

/** skills.sh search hit. `source` is `owner/repo` when the skill lives on GitHub. */
export type SkillHit = { name: string; source: string; skillId: string; installs: number };

const SEARCH_API = process.env.SKILLLIB_SKILLS_API || "https://skills.sh";
const MAX_BYTES = 32 * 1024 * 1024;
// Agents wait on these commands: a connection that stalls must end, not hang.
const SEARCH_TIMEOUT_MS = 15_000;
const DOWNLOAD_TIMEOUT_MS = 120_000;
const TAR_TIMEOUT_MS = 60_000;
const timedOut = (err: unknown) => err instanceof Error && (err.name === "TimeoutError" || err.name === "AbortError");
// What the archive unpacks to: a small download can hold a very large tree, which would then be hashed and copied.
const MAX_EXTRACTED_BYTES = 256 * 1024 * 1024;

function extractedBytes(dir: string): number {
  let total = 0;
  for (const name of readdirSync(dir)) {
    const st = lstatSync(join(dir, name));
    total += st.isDirectory() ? extractedBytes(join(dir, name)) : st.size;
    if (total > MAX_EXTRACTED_BYTES) return total;
  }
  return total;
}
const SKIP = new Set(["node_modules", ".git", "dist", "build", ".next", "coverage"]);

export async function searchSkills(query: string): Promise<SkillHit[]> {
  const url = `${SEARCH_API}/api/search?${new URLSearchParams({ q: query, limit: "20" })}`;
  let res: Response;
  try {
    res = await fetch(url, { signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS) });
  } catch (err) {
    throw new Error(timedOut(err) ? `skills.sh search timed out after ${SEARCH_TIMEOUT_MS / 1000}s` : `skills.sh search failed (${err instanceof Error ? err.message : err})`);
  }
  if (!res.ok) throw new Error(`skills.sh search failed (${res.status})`);
  const data = (await res.json()) as { skills?: { name?: string; source?: string; skillId?: string; id?: string; installs?: number }[] };
  return (data.skills ?? []).map((s) => ({
    name: s.name || s.skillId || s.id || "",
    source: s.source || "",
    skillId: s.skillId || s.name || "",
    installs: s.installs ?? 0,
  }));
}

export type InstallSpec = { owner: string; repo: string; skill?: string; ref?: string } | { local: string };

const NAME = /^[A-Za-z0-9_.-]+$/;

/** `owner/repo`, `owner/repo@skill`, `owner/repo/skill`, a skills.sh or GitHub URL, or a local folder. */
export function parseInstallSpec(input: string): InstallSpec | null {
  const trimmed = input.trim().replace(/\/+$/, "");
  if (!trimmed) return null;
  if (trimmed.startsWith(".") || trimmed.startsWith("/") || trimmed.startsWith("~") || /^[A-Za-z]:[\\/]/.test(trimmed)) {
    return { local: trimmed.replace(/^~(?=$|[\\/])/, userHome()) };
  }
  let text = trimmed;
  // Pasted without the scheme: still that site's URL, not an owner named "github.com".
  const asUrl = /^(www\.)?(github\.com|skills\.sh)\//.test(trimmed) ? `https://${trimmed}` : trimmed;
  try {
    const url = new URL(asUrl);
    const host = url.hostname.replace(/^www\./, "");
    const parts = url.pathname.split("/").filter(Boolean);
    // skills.sh/site/<host>/<skill>: hosted on any website, not on GitHub. "site" isn't an owner.
    if (host === "skills.sh" && parts[0] === "site") return null;
    if (host === "skills.sh" && parts.length >= 2) text = parts.length >= 3 ? `${parts[0]}/${parts[1]}@${parts.slice(2).join("/")}` : `${parts[0]}/${parts[1]}`;
    else if (host === "github.com" && parts.length >= 2) {
      const repo = parts[1]!.replace(/\.git$/, "");
      if (parts[2] === "tree" && parts.length >= 4) return namePair(parts[0]!, repo, parts.slice(4).join("/") || undefined, parts[3]!);
      return namePair(parts[0]!, repo);
    } else return null;
  } catch {
    // not a URL
  }
  const at = text.split("@");
  if (at.length === 2 && at[0]?.includes("/") && at[1] && at[0].split("/").length === 2) {
    const [owner, repo] = at[0].split("/") as [string, string];
    return namePair(owner, repo, at[1]);
  }
  const parts = text.split("/");
  if (parts.length === 2) return namePair(parts[0]!, parts[1]!);
  if (parts.length >= 3) return namePair(parts[0]!, parts[1]!, parts.slice(2).join("/"));
  return null;
}

function namePair(owner: string, repo: string, skill?: string, ref?: string): InstallSpec | null {
  if (!NAME.test(owner) || !NAME.test(repo) || owner === "." || repo === "." || owner === ".." || repo === "..") return null;
  // A branch or tag from a tree/ URL: one path part. (One with a "/" can't be told from the folder after it.)
  if (ref !== undefined && (!NAME.test(ref) || ref === "." || ref === "..")) return null;
  return { owner, repo, ...(skill ? { skill } : {}), ...(ref ? { ref } : {}) };
}

function escapes(root: string, path: string): boolean {
  const base = realpathOrNull(root);
  const real = realpathOrNull(path);
  if (!base || !real) return true;
  return real !== base && !real.startsWith(base + sep);
}

/**
 * Removes every link under `root` that points outside `root`, or at nothing. For downloaded content only:
 * copySkill follows links, so a link out of the download would copy a file of the user's into the library.
 * The link is removed, never what it points to. Returns the links removed.
 */
export function dropOutsideLinks(root: string): string[] {
  const base = realpathOrNull(root);
  if (!base) return [];
  const dropped: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      const st = lstatSync(path);
      if (st.isSymbolicLink()) {
        if (escapes(base, path)) {
          unlinkSync(path);
          dropped.push(path);
        }
        // A link that stays inside the download isn't followed here: its target is walked where it really is.
      } else if (st.isDirectory()) walk(path);
    }
  };
  walk(base);
  return dropped;
}

/** Skill folders under `root`. A directory with SKILL.md is one skill; we don't look inside it. */
export function findSkillDirs(root: string, depth = 0): string[] {
  if (depth > 6 || !isDir(root)) return [];
  if (isSkillDir(root)) return escapes(root, root) ? [] : [root];
  let names: string[] = [];
  try {
    names = readdirSync(root);
  } catch {
    return [];
  }
  return names.filter((n) => !n.startsWith(".") && !SKIP.has(n)).flatMap((n) => {
    const path = join(root, n);
    const st = lstatSync(path, { throwIfNoEntry: false });
    if (!st?.isDirectory()) return [];
    if (st.isSymbolicLink() && escapes(root, path)) return [];
    return findSkillDirs(path, depth + 1);
  });
}

/** The skill folders a name picks. A path (`skills/foo`) picks that folder; a bare name picks by folder or SKILL.md name. */
export function skillNamed(root: string, dirs: string[], skill: string | undefined): string[] {
  if (!skill) return dirs;
  const parts = skill.split("/").filter(Boolean);
  if (parts.length > 1) {
    const exact = dirs.filter((d) => relative(root, d).split(sep).join("/") === parts.join("/"));
    if (exact.length) return exact;
  }
  const want = parts.pop()!;
  return dirs.filter((d) => basename(d) === want || readSkillInfo(d).name === want);
}

/**
 * A downloaded repo that is one skill (SKILL.md at its root) sits in a folder GitHub names after the archive.
 * The skill's name is its folder's name, so the folder is renamed: to the name SKILL.md gives, or the repo's.
 * Returns the root to use from now on.
 */
export function nameRootSkill(dest: string, root: string, repo: string): string {
  if (root === dest || !isSkillDir(root)) return root;
  const given = readSkillInfo(root).name;
  // readSkillInfo falls back to the folder's name: that is the archive's name, the one to replace.
  const name = given !== basename(root) && NAME.test(given) && given !== "." && given !== ".." ? given : repo;
  const named = join(dest, name);
  if (named === root) return root;
  renameSync(root, named);
  return named;
}

/** Downloads a public GitHub repo tarball and returns the extracted root. Caller deletes `tmp`. */
export async function downloadGitHub(owner: string, repo: string, ref = "HEAD"): Promise<{ tmp: string; root: string; dropped: number }> {
  const dest = mkdtempSync(join(tmpdir(), "skilllib-"));
  const archive = join(dest, "repo.tar.gz");
  const url = `https://codeload.github.com/${owner}/${repo}/tar.gz/${encodeURIComponent(ref)}`;
  let res: Response;
  try {
    res = await fetch(url, { redirect: "follow", signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
  } catch (err) {
    rmSync(dest, { recursive: true, force: true });
    throw new Error(`couldn't download ${owner}/${repo} (${err instanceof Error ? err.message : err})`);
  }
  if (!res.ok || !res.body) {
    rmSync(dest, { recursive: true, force: true });
    throw new Error(res.status === 404 ? `${owner}/${repo}${ref === "HEAD" ? "" : ` (${ref})`} not found on GitHub` : `couldn't download ${owner}/${repo} (${res.status})`);
  }
  const host = new URL(res.url).hostname;
  if (host !== "codeload.github.com" && host !== "github.com") {
    rmSync(dest, { recursive: true, force: true });
    throw new Error(`refusing to download ${owner}/${repo} from ${host}`);
  }
  let bytes = 0;
  try {
    await pipeline(
      Readable.from(
        (async function* () {
          const reader = res.body!.getReader();
          for (;;) {
            const { done, value } = await reader.read();
            if (done) return;
            bytes += value.byteLength;
            if (bytes > MAX_BYTES) throw new Error(`${owner}/${repo} is larger than ${MAX_BYTES / 1024 / 1024}MB`);
            yield value;
          }
        })(),
      ),
      createWriteStream(archive),
    );
    execFileSync("tar", ["-xzf", archive, "-C", dest], { stdio: "ignore", timeout: TAR_TIMEOUT_MS });
    if (extractedBytes(dest) > MAX_EXTRACTED_BYTES) throw new Error(`${owner}/${repo} is larger than ${MAX_EXTRACTED_BYTES / 1024 / 1024}MB once unpacked`);
  } catch (err) {
    rmSync(dest, { recursive: true, force: true });
    if (timedOut(err)) throw new Error(`couldn't download ${owner}/${repo} (timed out after ${DOWNLOAD_TIMEOUT_MS / 1000}s)`);
    if (err instanceof Error && /larger than|couldn't download/.test(err.message)) throw err;
    throw new Error(`couldn't extract ${owner}/${repo}`);
  }
  rmSync(archive, { force: true });
  const dropped = dropOutsideLinks(dest).length;
  const top = readdirSync(dest);
  const root = nameRootSkill(dest, top.length === 1 && statSync(join(dest, top[0]!)).isDirectory() ? join(dest, top[0]!) : dest, repo);
  return { tmp: dest, root, dropped };
}

export type InstalledSkill = {
  name: string;
  source: string;
  status: "added" | "updated" | "unchanged" | "exists" | "skipped";
  reason?: string;
  project?: Change;
  /** Global folders the skill was written to. */
  global?: string[];
  /** What the check found. Without --allow-risky, the reason the skill was skipped. */
  findings?: Finding[];
  /** Where a global copy's edits went before --force replaced it; `skilllib restore` puts them back. */
  backedUp?: string;
};

/**
 * Copies the library skill into the fewest global folders the enabled harnesses
 * read, and marks it kept. A copy already there with content the library has no
 * version of is left alone unless `force`; then it goes to ~/.skilllib/edit-backup first (`backedUp`).
 */
export function installGlobal(name: string, { force = false } = {}): { ok: true; dirs: string[]; backedUp?: string } | { ok: false; reason: string } {
  const latest = latestVersion(name);
  if (!latest) return { ok: false, reason: "not in the library" };
  const parents = globalInstallDirs(enabledHarnesses());
  if (!parents.length) return { ok: false, reason: "no agents chosen yet (skilllib harnesses)" };
  const [primary, ...links] = parents;
  const dest = join(primary!, name);
  if (entryExists(dest) && !isLink(dest) && !isDir(dest)) return { ok: false, reason: `${dest} is a file` };
  const there = treeHash(dest);
  if (there && there !== latest.hash && versionForHash(name, there) === null && !force) {
    return { ok: false, reason: `${name} is already global, with edits that aren't in your library (pass --force to replace them)` };
  }
  let backedUp: string | undefined;
  if (there !== latest.hash) {
    // A link's target stays where it is; a real copy with edits the library lacks goes to the backups, as update and sync do.
    if (isLink(dest)) rmSync(dest, { force: true });
    else if (there && versionForHash(name, there) === null) backedUp = stash(dest, "edit-backup");
    mkdirSync(primary!, { recursive: true });
    copySkill(versionDir(name, latest.version), dest);
  }
  const wrote = [dest];
  for (const dir of links) {
    const link = join(dir, name);
    if (isLink(link) && realpathOrNull(link) === null) rmSync(link, { force: true });
    else if (entryExists(link)) {
      if (realpathOrNull(link) === realpathOrNull(dest)) wrote.push(link);
      continue;
    }
    mkdirSync(dir, { recursive: true });
    linkDir(realpathOrNull(dest) ?? dest, join(realpathOrNull(dir) ?? dir, name));
    wrote.push(link);
  }
  setKeepGlobal([name], true);
  return { ok: true, dirs: wrote, ...(backedUp ? { backedUp } : {}) };
}

/**
 * Imports skill folders into the library, then into this project or the global folders. Each is checked first:
 * one with findings goes nowhere, not even the library, unless `allowRisky`. `force` doesn't allow it.
 */
export function installFound(
  dirs: string[],
  source: string,
  { force = false, global = false, allowTracked = false, allowRisky = false }: { force?: boolean; global?: boolean; allowTracked?: boolean; allowRisky?: boolean } = {},
): InstalledSkill[] {
  const root = global ? null : projectHere();
  const label = source.startsWith("/") || source.startsWith(".") ? source : `skills.sh: ${source}`;
  return dirs.map((dir) => {
    // The download, not the copy: copySkill leaves node_modules out, and that folder is a sign.
    const findings = auditSkill(dir);
    if (findings.length && !allowRisky) {
      return { name: basename(dir), source, status: "skipped", reason: `not installed, it ${riskSaid(findings)} (pass --allow-risky if you trust it)`, findings };
    }
    let imported: ReturnType<typeof importSkill>;
    try {
      imported = importSkill(dir, { force, findings });
    } catch (err) {
      // One that can't be copied: the others in a pack still are, and all are listed.
      return { name: basename(dir), source, status: "skipped", reason: `not installed (${err instanceof Error ? err.message : err})`, ...(findings.length ? { findings } : {}) };
    }
    if (imported.status !== "exists") recordOrigin(imported.name, label);
    const row: InstalledSkill = { ...imported, source };
    if (imported.status === "exists") {
      row.reason = "the library already has a different version (pass --force)";
      return row;
    }
    if (global) {
      const placed = installGlobal(imported.name, { force });
      if (!placed.ok) {
        row.status = "skipped";
        row.reason = placed.reason;
      } else {
        row.global = placed.dirs;
        if (placed.backedUp) row.backedUp = placed.backedUp;
      }
      return row;
    }
    if (!root) return row;
    row.project = addSkill(root, imported.name, { force, allowTracked });
    if (row.project.action === "skipped") {
      row.status = "skipped";
      row.reason = `${row.project.reason} (${row.name} is in your library)`;
    }
    return row;
  });
}

/**
 * What to pass to `install` for a name: the skills with just that name, else the other matches. Only a GitHub repo's
 * (skills.sh also lists skills that any website serves), and only plain ids: an agent runs a command with one of these.
 */
export function sourcesFor(name: string, hits: SkillHit[]): string[] {
  const able = hits.filter((h) => /^[\p{L}\p{N}_./:-]+$/u.test(h.skillId) && parseInstallSpec(`${h.source}@${h.skillId}`));
  const exact = able.filter((h) => h.skillId === name || h.name === name);
  return (exact.length ? exact : able).map((h) => `${h.source}@${h.skillId}`);
}

/** Local folder, or a downloaded GitHub repo. `many` is a repo with several skills and no name picked. */
export async function resolveInstallDir(spec: InstallSpec): Promise<{ tmp?: string; dirs: string[]; source: string; many: boolean; dropped?: number }> {
  if ("local" in spec) {
    const path = resolve(spec.local);
    if (!existsSync(path)) throw new Error(`${path} doesn't exist`);
    const dirs = isSkillDir(path) ? [path] : findSkillDirs(path);
    return { dirs, source: path, many: dirs.length > 1 };
  }
  const got = await downloadGitHub(spec.owner, spec.repo, spec.ref);
  const source = spec.skill ? `${spec.owner}/${spec.repo}@${spec.skill}` : `${spec.owner}/${spec.repo}`;
  let dirs: string[];
  try {
    dirs = skillNamed(got.root, findSkillDirs(got.root), spec.skill);
  } catch (err) {
    // The caller only gets `tmp` to remove when this returns.
    rmSync(got.tmp, { recursive: true, force: true });
    throw err;
  }
  return { tmp: got.tmp, dirs, source, many: !spec.skill && dirs.length > 1, dropped: got.dropped };
}
