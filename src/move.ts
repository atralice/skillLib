import type { Finding } from "./audit.js";
import { basename } from "node:path";
import { addRefusal, addSkill, blindSaid, blindWithoutGlobal, copiesDiffer, deleteGlobal, entryExists, importSkill, strandedLinks, inTheWaySaid, trackBlocker, unloadGlobal, withoutForceHint, type Change } from "./library.js";
import { messageOf } from "./output.js";
import { realPath } from "./paths.js";
import { treeHash } from "./skills.js";
import { knownProjects } from "./project.js";
import { harness } from "./harnesses.js";
import { recordOrigin, type SourcedSkill } from "./sources.js";

type GlobalSkill = Pick<SourcedSkill, "name" | "path" | "links" | "harnesses">;

/** What moving one global skill into repos did. `changes` is empty when it never got that far; `left`: links (a repo's or its packages') now pointing at nothing, though a copy in the repo serves them (see strandedLinks). `findings`: signs of malware in the skill, when it went into your library. `stopped`: an error ended it partway, and `changes` has what came before. */
export type GlobalMove = { name: string; moved: boolean; reason?: string; changes: [root: string, change: Change][]; left?: string[]; findings?: Finding[]; stopped?: true };

/**
 * Moves global skills into the repos that need them: each goes into your library (unless it's already
 * there), is added to every repo, and only then stops loading globally (restorable from the backups).
 * A skill a repo couldn't take keeps loading globally, so no agent loses it. Copies of one skill in
 * several global folders move together; `label` names a repo in the reasons.
 */
export function moveGlobalSkills(
  skills: GlobalSkill[],
  roots: string[],
  {
    group,
    allowTracked = false,
    label = basename,
    allowTrackedHint = "re-run with --allow-tracked",
  }: {
    group?: string;
    allowTracked?: boolean;
    label?: (root: string) => string;
    /** What to say when only --allow-tracked would help (the app asks instead). */
    allowTrackedHint?: string;
  } = {},
): GlobalMove[] {
  const byName = new Map<string, GlobalSkill[]>();
  for (const m of skills) byName.set(m.name, [...(byName.get(m.name) ?? []), m]);
  /** `done`: what it has done so far, for when an error ends it. */
  const moveOne = (name: string, copies: GlobalSkill[], done: { changes: GlobalMove["changes"]; risk: { findings?: Finding[] }; kept: string }): GlobalMove => {
    const { changes } = done;
    if (copiesDiffer(copies.map((m) => m.path)))
      return { name, moved: false, reason: `your global copies of ${name} differ; nothing moved (keep one first: skilllib tidy --global)`, changes: [] };
    // In a repo you're not moving it to that holds it, an agent that would then lack it (see blindWithoutGlobal):
    // checked before anything changes.
    const elsewhere = blindWithoutGlobal(name, copies, knownProjects().filter((p) => !roots.some((r) => realPath(r) === realPath(p))));
    if (elsewhere.length) return { name, moved: false, reason: `nothing moved: ${blindSaid(name, elsewhere, label)}`, changes: [] };
    // A repo you're moving it to that can't take it (a skills folder add would use isn't one in the repo, the team's
    // committed copy, a different copy already there): refused before anything is written, the library included.
    const hash = treeHash(copies[0]!.path) ?? "";
    const cant = roots.flatMap((root) => ((b) => (b ? [`${label(root)} (${withoutForceHint(b)})`] : []))(trackBlocker(root, name) ?? addRefusal(root, name, hash)));
    if (cant.length) return { name, moved: false, reason: `nothing moved: it can't be added to ${cant.join(", ")}`, changes: [] };
    // Your library already has a different skill by that name: moving this one would swap in the other.
    const { status: imported, findings } = importSkill(copies[0]!.path);
    const risk = (done.risk = findings && imported === "added" ? { findings } : {});
    if (imported === "exists")
      return { name, moved: false, reason: `your library has a different ${name}; nothing moved (update your library from this copy first)`, changes: [] };
    // The library copy stays (it's only a copy), but say so: the move didn't otherwise happen.
    const kept = (done.kept = imported === "added" ? `; it's in Your skills now` : "");
    if (group) recordOrigin(name, `group: ${group}`);
    for (const root of roots) changes.push([root, addSkill(root, name, { allowTracked })]);
    const skipped = changes.filter(([, c]) => c.action === "skipped");
    // add's own hints (--force) aren't move's: say what to do instead.
    const why = (reason = "") => (withoutForceHint(reason) === reason ? reason : `${withoutForceHint(reason)}: move or remove it there first`);
    if (skipped.length) return { name, moved: false, reason: `not added to ${skipped.map(([r, c]) => `${label(r)} (${why(c.reason)})`).join(", ")}, so it still loads globally${kept}`, changes, ...risk };
    // A link kept out (git tracks the folder, or something is in the way), so an agent you use couldn't see it
    // there: keep the global copy until that's sorted. The same check as for the other repos, said per repo.
    const blindIn = changes.flatMap(([root, c]) => ((b) => (b.length ? [{ root, c, b }] : []))(blindWithoutGlobal(name, copies, [root])));
    if (blindIn.length) {
      const per = blindIn.map(({ root, c, b }) => {
        // Each agent where it is (a package of that repo, say), not only the repo.
        const who = b.map((x) => `${harness(x.id).name}${realPath(x.root) === realPath(root) ? "" : ` in ${label(x.root)}`}`).join(", ");
        // What would help there: clear the way; commit the copy (git doesn't share it); or allow links where git tracks the folder.
        const next = c.inTheWay?.length
          ? `${inTheWaySaid(root, c.inTheWay)}: clear the way, then run skilllib link there`
          : c.uncommitted?.length
            ? `git tracks ${c.uncommitted.join(", ")} but not the skill's copy: commit it first, then allow the link there`
            : c.blocked?.length
              ? `git tracks ${c.blocked.join(", ")}: ${allowTrackedHint}`
              : blindSaid(name, b, label);
        return `${who} ${b.every((x) => realPath(x.root) === realPath(root)) ? `in ${label(root)} ` : `(${label(root)}) `}couldn't see it (${next})`;
      });
      return { name, moved: false, reason: `added, but ${per.join("; ")}, so it still loads globally`, changes, ...risk };
    }
    // Found before the copies go: a broken link isn't found as a skill afterwards.
    const left = strandedLinks(name, copies, [...roots, ...knownProjects()], label);
    const failed = copies.map((m) => unloadGlobal(m.path, m.links)).find((r) => !r.ok);
    return failed && !failed.ok ? { name, moved: false, reason: failed.reason, changes, ...risk } : { name, moved: true, changes, ...risk, ...(left.length ? { left } : {}) };
  };
  return [...byName].map(([name, copies]) => {
    const done: Parameters<typeof moveOne>[2] = { changes: [], risk: {}, kept: "" };
    try {
      return moveOne(name, copies, done);
    } catch (err) {
      // One that can't be read, say: the others still move, and all are listed, with what was done for this one.
      return { name, moved: false, reason: `the move stopped: ${messageOf(err)}${done.kept}`, changes: done.changes, ...done.risk, stopped: true };
    }
  });
}

/** What removing one global skill did. `left`: as in GlobalMove. */
export type GlobalRemoval = { name: string; removed: boolean; reason?: string; left?: string[] };

/**
 * Removes global skills by name, every copy of each (restorable from the backups). Like a move, never while an
 * agent in one of your repos would then lack a skill that repo holds: checked before anything goes.
 */
export function removeGlobalSkills(skills: GlobalSkill[], roots: string[] = knownProjects(), label: (root: string) => string = basename): GlobalRemoval[] {
  const byName = new Map<string, GlobalSkill[]>();
  for (const m of skills) byName.set(m.name, [...(byName.get(m.name) ?? []), m]);
  return [...byName].map(([name, copies]): GlobalRemoval => {
    const blind = blindWithoutGlobal(name, copies, roots);
    if (blind.length) return { name, removed: false, reason: `nothing removed: ${blindSaid(name, blind, label)}` };
    // Found before the copies go: a broken link isn't found as a skill afterwards.
    const left = strandedLinks(name, copies, roots, label);
    for (const m of copies) {
      // A copy that was a link through another one went with it.
      if (!entryExists(m.path)) continue;
      const r = deleteGlobal(m.path, m.links);
      if (!r.ok) return { name, removed: false, reason: r.reason };
    }
    return { name, removed: true, ...(left.length ? { left } : {}) };
  });
}
