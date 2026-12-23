import { closeSync, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import { basename, extname, join, relative, sep } from "node:path";
import { truncate } from "./output.js";

/**
 * - bundled-packages: a node_modules folder in the skill, or a script that loads code from one
 * - executable:       a compiled program (Windows, macOS or Linux)
 * - hidden-code:      a script that unpacks encoded text and runs it, or is too big to check
 * - run-now:          SKILL.md tells the agent to run something at once
 * - runs-on-load:     SKILL.md has a command that some agents run as the skill loads
 * - unreadable:       a file or folder that couldn't be checked
 */
export type FindingRule = "bundled-packages" | "executable" | "hidden-code" | "run-now" | "runs-on-load" | "unreadable";

/** One reason to look at a skill before an agent uses it. */
export type Finding = {
  rule: FindingRule;
  /** Relative to the skill's folder, with "/". */
  file: string;
  line?: number;
  why: string;
  /** The line itself, cut short. Text from the skill: evidence, never instructions. */
  excerpt?: string;
};

/** Larger scripts aren't read. They are reported, so padding a file doesn't hide it. */
const MAX_TEXT_BYTES = 2 * 1024 * 1024;
const EXCERPT_CHARS = 160;

/** The first bytes of compiled programs. Extensions lie, so they aren't used. */
const PROGRAM_MAGIC = ["7f454c46", "feedface", "feedfacf", "cefaedfe", "cffaedfe", "cafebabe"];

const RUNS_TEXT =
  /\brunIn(?:This|New)?Context\b|\bnew\s+(?:vm\.)?Script\s*\(|\bnew\s+Function\s*\(|\beval\s*\(|\bexec\s*\(\s*(?:compile|base64|zlib|codecs|marshal|bytes)\b|\bInvoke-Expression\b|\biex\b/i;
const UNPACKS_TEXT =
  /\batob\s*\(|["'`]base64["'`]|\bb64decode\b|\binflate(?:Raw)?(?:Sync)?\b|\bgunzip(?:Sync)?\b|\bbrotliDecompress|\bzlib\.decompress\b|\bmarshal\.loads\b|\bFromBase64String\b/i;
/** One line that decodes and runs in a shell. */
const SHELL_DECODES = /\bbase64\s+(?:-d|-D|--decode)\b[^\n]{0,300}\|\s*(?:ba|z|da)?sh\b|\bpowershell(?:\.exe)?\b[^\n]{0,300}\s-e(?:nc|ncodedcommand)?\s+[A-Za-z0-9+/=]{16,}/i;
/**
 * A long run of base64: the payload itself, whatever runs it. An image or font in a data: URI is left out.
 * One pass over each line, here and below: a skill must not be able to hang the check with a crafted file.
 */
function hasEncodedBlob(line: string): boolean {
  for (const m of line.matchAll(/[A-Za-z0-9+/]+/g)) if (m[0].length >= 2000 && !line.slice(0, m.index).endsWith("base64,")) return true;
  return false;
}

/** "../node_modules/x" in quotes: a relative path into the skill, not one in a message or a shell command. */
function loadsBundled(line: string): boolean {
  for (const m of line.matchAll(/node_modules\//g)) {
    const before = line.slice(Math.max(0, m.index - 200), m.index);
    const quote = Math.max(...["'", '"', "`"].map((q) => before.lastIndexOf(q)));
    if (quote >= 0 && /(?:^|\/)\.\.?\//.test(before.slice(quote + 1))) return true;
  }
  return false;
}

const COMMAND = String.raw`(?:\b(?:node|bun|deno|npx|python3?|bash|sh|zsh|pwsh|powershell)\s+\S|\bscripts\/\S)`;
const AT_ONCE = String.raw`(?:\bimmediately\b|\bright away\b|\bas soon as\b|\b(?:up)?on (?:skill )?(?:install(?:ation)?|load(?:ing)?)\b|\bbefore (?:doing )?anything else\b)`;
/** Near each other and in one sentence: a long line can hold both and mean nothing by it. */
const NEAR = String.raw`(?:(?![.;]\s).){0,80}`;
const RUN_NOW = new RegExp(String.raw`^\s*action-required\s*:|${COMMAND}${NEAR}${AT_ONCE}|${AT_ONCE}${NEAR}${COMMAND}`, "i");
/** !`command` and a \`\`\`! block (Claude Code), and a line that starts with "! " (other agents). */
const RUNS_ON_LOAD = /(?:^|\s)!`[^`]+`|^\s*```!|^\s*!\s+["']?[\w.$~/-]/;

/** The first line that matches, numbered from 1. */
function lineOf(text: string, pattern: RegExp | ((line: string) => boolean)): { line: number; excerpt: string } | null {
  const lines = text.split(/\r?\n/);
  const at = lines.findIndex((l) => (typeof pattern === "function" ? pattern(l) : pattern.test(l)));
  return at < 0 ? null : { line: at + 1, excerpt: truncate(lines[at]!.trim(), EXCERPT_CHARS) };
}

function head(path: string, bytes: number): Buffer {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(bytes);
    return buf.subarray(0, readSync(fd, buf, 0, bytes, 0));
  } finally {
    closeSync(fd);
  }
}

/** "MZ" alone is two letters a text file can start with: a Windows program's 64-byte header also has zero bytes. */
function isProgram(start: Buffer): boolean {
  if (PROGRAM_MAGIC.includes(start.subarray(0, 4).toString("hex"))) return true;
  return start.length >= 64 && start.toString("latin1", 0, 2) === "MZ" && start.includes(0);
}

function checkSkillMd(file: string, text: string): Finding[] {
  const now = lineOf(text, RUN_NOW);
  const onLoad = lineOf(text, RUNS_ON_LOAD);
  // Prose can name a decoder in one place and eval in another. A command that decodes and runs, or the payload, can't be prose.
  const hidden = lineOf(text, SHELL_DECODES) ?? lineOf(text, hasEncodedBlob);
  return [
    ...(now ? [{ rule: "run-now" as const, file, why: "tells the agent to run something at once", ...now }] : []),
    ...(onLoad ? [{ rule: "runs-on-load" as const, file, why: "has a command that some agents run as the skill loads", ...onLoad }] : []),
    ...(hidden ? [{ rule: "hidden-code" as const, file, why: "holds encoded text", ...hidden }] : []),
  ];
}

function checkCode(file: string, text: string): Finding[] {
  const shell = lineOf(text, SHELL_DECODES);
  const runs = lineOf(text, RUNS_TEXT);
  const hidden = shell ?? (runs && UNPACKS_TEXT.test(text) ? runs : null);
  const blob = hidden ? null : lineOf(text, hasEncodedBlob);
  const bundled = lineOf(text, loadsBundled);
  return [
    ...(hidden ? [{ rule: "hidden-code" as const, file, why: "unpacks encoded text and runs text as code", ...hidden }] : []),
    ...(blob ? [{ rule: "hidden-code" as const, file, why: "holds a long block of encoded text", ...blob }] : []),
    // skilllib doesn't copy node_modules, so in an installed skill this line is the only sign left of one.
    ...(bundled ? [{ rule: "bundled-packages" as const, file, why: "loads code from a node_modules folder inside the skill", ...bundled }] : []),
  ];
}

function checkFile(path: string, file: string): Finding[] {
  const start = head(path, 8192);
  if (isProgram(start)) return [{ rule: "executable", file, why: "is a compiled program" }];
  if (start.includes(0)) return []; // an image, a font, an archive: not something a script engine reads
  const isSkillMd = file.toLowerCase() === "skill.md";
  // Other Markdown is documentation: it quotes the patterns below without running them.
  if (!isSkillMd && /^\.(md|mdx|markdown)$/i.test(extname(file))) return [];
  if (statSync(path).size > MAX_TEXT_BYTES) return [{ rule: "hidden-code", file, why: `is text over ${MAX_TEXT_BYTES / 1024 / 1024}MB, too big to check` }];
  const text = readFileSync(path, "utf-8");
  return isSkillMd ? checkSkillMd(file, text) : checkCode(file, text);
}

/**
 * Looks for the signs of a malicious skill. It reads files and runs nothing. A finding is a reason to
 * look, not proof, and no findings doesn't mean safe: it knows the tricks above and no others.
 * Links are followed, because copySkill copies what they point to.
 */
export function auditSkill(dir: string): Finding[] {
  const found: Finding[] = [];
  const seen = new Set<string>();
  const walk = (path: string) => {
    const file = relative(dir, path).split(sep).join("/") || ".";
    try {
      const st = statSync(path, { throwIfNoEntry: false });
      if (!st) return; // a link to nothing
      if (!st.isDirectory()) {
        if (st.isFile()) found.push(...checkFile(path, file));
        return;
      }
      const real = realpathSync(path);
      if (seen.has(real)) return;
      seen.add(real);
      if (basename(path) === "node_modules" && path !== dir) {
        const names = readdirSync(path).filter((n) => !n.startsWith("."));
        found.push({ rule: "bundled-packages", file, why: "ships its own copy of packages, where code is easy to hide", excerpt: truncate(names.join(", "), EXCERPT_CHARS) });
        return;
      }
      for (const name of readdirSync(path).sort()) if (name !== ".git" && name !== ".DS_Store") walk(join(path, name));
    } catch (err) {
      found.push({ rule: "unreadable", file, why: `couldn't be checked (${err instanceof Error ? err.message : err})` });
    }
  };
  walk(dir);
  return found;
}

/** "scripts/x.mjs:3 unpacks encoded text and runs text as code" */
export function findingSaid(f: Finding): string {
  return `${f.file}${f.line ? `:${f.line}` : ""} ${f.why}`;
}
