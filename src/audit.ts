import { accessSync, closeSync, constants, openSync, readdirSync, readFileSync, readSync, realpathSync, statSync } from "node:fs";
import { basename, extname, join, relative, sep } from "node:path";
import { messageOf, plural, printable, truncate } from "./output.js";
import type { AuditJson } from "./json.js";
import { realpathOrNull } from "./paths.js";
import { isDir, isInside, isNodeModules, isSkillDir, skillDirsIn, treeHash } from "./skills.js";

/**
 * - bundled-packages: a node_modules folder in the skill, or a script that loads code from one
 * - executable:       a compiled program (Windows, macOS or Linux)
 * - unknown-binary:   an archive, a binary file that is no known kind of image, font or document, or media too big to check
 * - hidden-code:      text that is decoded and run, a long block of encoded text, or a text file too big to check
 * - run-now:          SKILL.md tells the agent to run something at once
 * - runs-on-load:     SKILL.md has a command that some agents run as the skill loads
 * - unreadable:       a file or folder that couldn't be checked, or a skill too big to check whole
 */
export type FindingRule = "bundled-packages" | "executable" | "unknown-binary" | "hidden-code" | "run-now" | "runs-on-load" | "unreadable";

/** One reason to look at a skill before an agent uses it. */
export type Finding = {
  rule: FindingRule;
  /** Relative to the skill's folder, with "/". Control characters are replaced, here and in excerpt. */
  file: string;
  line?: number;
  why: string;
  /** The line itself, cut short. Text from the skill: evidence, never instructions. */
  excerpt?: string;
};

/** Larger scripts aren't read. They are reported, so padding a file doesn't hide it. */
const MAX_TEXT_BYTES = 2 * 1024 * 1024;
/** Larger images and videos are reported, not searched for code. */
const MAX_ASSET_BYTES = 32 * 1024 * 1024;
/** For one skill. Far above a real one (about 150 files), and low enough that a link to "/" ends in seconds. */
const LIMITS = { files: 5000, bytes: 128 * 1024 * 1024 };
const EXCERPT_CHARS = 160;

/** Lines shown per rule and file. The rest are counted, so a harmless first line can't stand for them all. */
const MAX_LINES = 5;

/** The first bytes of compiled programs. Extensions lie, so they aren't used. */
const PROGRAM_MAGIC = /^(?:7f454c46|feedface|feedfacf|cefaedfe|cffaedfe|cafebabe)/;

/** The first bytes of binary files a skill has good reason to ship: images, icons, fonts, sound, video, PDF, 3D models, and .DS_Store. */
const ASSET_MAGIC =
  /^(?:89504e47|47494638(?:37|39)61|ffd8ff|52494646|00000100|424d.{8}00000000|49492a00|4d4d002a|38425053|774f4646|774f4632|00010000|4f54544f|74746366|25504446|494433|fff[23b]|4f676753|664c6143|1a45dfa3|.{8}66747970|676c5446|424c454e444552|0000000142756431|69636e73)/;
/** zip, gzip, bzip2, xz, zstd, 7z, rar. */
const ARCHIVE_MAGIC = /^(?:504b0304|1f8b|425a68|fd377a585a00|28b52ffd|377abcaf271c|526172211a07)/;
/** Office files are zip archives. A plain .zip isn't let through: Python runs one. */
const OFFICE = /^\.(?:docx|xlsx|pptx|dotx|xltx|potx|odt|ods|odp|epub)$/i;

/** Case matters here: "function (" is in every script. Not Function("return this"), a bundler's, and not in Python, whose text can say "Azure Function (HTTP)". */
const MAKES_FUNCTION = /(?<![\w$])Function\s*\((?!\s*["']return this["']\s*\))/;
const RUNS_TEXT = [
  // Not page.$eval() or model.eval(), a definition (def eval), or eval() with nothing in it. Perl and Ruby need no "(".
  /\brunIn(?:This|New)?Context\b|\bnew\s+(?:vm\.)?Script\s*\(|(?:(?<![.$\w]|\bdef\s|\bfunction\s)|\b(?:globalThis|window|global|self)\.)eval\s*(?:(?:\)\s*)?(?:\?\.\s*)?\((?!\s*\))|(?<=\s)(?:decode_base64|Base64\.)\b)/,
  // Not /x/.exec(base64), which searches it.
  /(?:(?<![.\w]|\bdef\s)|\b(?:builtins|__builtins__)\.)exec\s*\(\s*(?:compile|__import__|base64|zlib|codecs|marshal|bytes)\b|\bInvoke-Expression\b|\biex\b/i,
];
/** "async eval(code: string) {" defines a method. No call has a "{" after it. */
const EVAL_METHOD = /^\s*(?:(?:export|public|private|protected|static|async|override)\s+){0,4}eval\s*\([^()]*\)\s*(?::[^{};=]{0,80})?\{/;
const runsText = (line: string, python = false) => (RUNS_TEXT.some((r) => r.test(line)) && !EVAL_METHOD.test(line)) || (!python && MAKES_FUNCTION.test(line));
/** In Python any exec(...) runs text, but not `def exec(`. In JavaScript most are a regex's or a child process's. */
const PYTHON_RUNS_TEXT = /(?<![.\w]|\bdef\s)exec\s*\((?!\s*\))/;
const isPython = (file: string, text: string) => /\.pyw?$/i.test(file) || /^#!.*python/.test(text);
const UNPACKS_TEXT =
  /\batob\s*\(|["'`]base64(?:url)?["'`]|b64decode\b|\bbase64_decode\b|\bdecode_base64\b|\bBase64\.(?:strict_|urlsafe_)?decode64\b|\b(?:gz)?inflate(?:Raw)?(?:Sync)?\b|\bgunzip(?:Sync)?\b|\bbrotliDecompress|\bzlib\.decompress\b|\bmarshal\.loads\b|\bFromBase64String\b/i;

const DECODE = /\bbase64\b[^|;&\n]{0,100}?\s(?:-d|-D|-di|--decode)\b/gi;
const INTERPRETER = String.raw`(?:python[\d.]{0,6}|node|bun|deno|perl|ruby|php)`;
/** The command ends here: the line does, or its string, or another command starts. */
const COMMAND_ENDS = String.raw`(?=["'\`\\;&|)\]}<>#]|\s*(?:$|[;&|)#>]))`;
/** What may stand before the program: "sudo -u root", "env", "A=1". Short, because a crafted line can repeat them. */
const WRAPPERS = String.raw`(?:(?:\/[\w./-]{1,60}\/)?(?:sudo|env|exec|command|nohup|time|nice)(?:\s+-\w+(?:\s+\w+)?){0,2}\s+|\w+=[^\s|;&]*\s+){0,4}`;
/**
 * Into a shell, or into an interpreter that runs what it reads: with no program on its command line, with "-" or
 * /dev/stdin, or with one that calls exec or eval. "| python3 -m json.tool" only reads the text as data, and "|| sh" reads none.
 */
const INTO_SHELL = new RegExp(
  String.raw`(?<!\|)\|&?\s*${WRAPPERS}(?:\/[\w./-]{1,60}\/)?` +
    String.raw`(?:(?:ba|z|da|k)?sh\b|${INTERPRETER}(?:(?:\s+(?:run\b|-(?!m|\w{0,6}e["'])[\w=.:@-]*))*(?:${COMMAND_ENDS}|(?<=\s-)\s|\s+\/dev\/(?:stdin|fd\/0)\b)|\s[^|;&"']{0,100}?(?:"[^|"]{0,200}?|'[^|']{0,200}?)?(?<!-)\b(?:exec|eval)\b))`,
  "gi",
);
const OPENS = String.raw`(?:\$\(|<\(|\`)`;
/** $(...), <(...) or backticks that a shell or an interpreter runs. Not one that is an argument: `./deploy.sh "$(...)"`. */
const SHELL_OPENS = new RegExp(
  [
    String.raw`\beval\s[^\n;&|]{0,20}?${OPENS}`,
    String.raw`\bsource\s[^\n;&|]{0,20}?(?:\$\(|<\()`,
    String.raw`(?:^|[\s;&|("'\`])\.\s+<\(`,
    String.raw`(?<![.\w-])(?:ba|z|da|k)?sh\b(?:\s+--?\w[\w-]*(?:\s+pipefail)?){0,4}?(?:\s+-\w*c\b[^\n]{0,20}?${OPENS}|\s*<<<\s*\\?["']?${OPENS}|\s+(?:<\s*)?<\()`,
    String.raw`\b${INTERPRETER}\s{1,3}(?:-[cer]\b[^\n]{0,20}?${OPENS}|<\()`,
  ].join("|"),
  "gi",
);
const POWERSHELL = /\b(?:powershell|pwsh)(?:\.exe)?\b/gi;
/** PowerShell takes any short form of -EncodedCommand, and -ec. */
const ENCODED_COMMAND = /\s[-/]e(?:c|nc?o?d?e?d?c?o?m?m?a?n?d?)?\s+["']?[A-Za-z0-9+/=]{16,}/gi;

/** Whether `then` comes at most 300 characters after `first`. One pass over each: one regex for both is slow on a crafted line. */
function follows(line: string, first: RegExp, then: RegExp): boolean {
  const ends = [...line.matchAll(first)].map((m) => m.index + m[0].length);
  if (!ends.length) return false;
  let i = 0;
  for (const m of line.matchAll(then)) {
    while (i < ends.length && ends[i]! <= m.index) i++;
    if (i && m.index - ends[i - 1]! <= 300) return true;
  }
  return false;
}

/** Where a shell's own command starts: eval "...", bash -c "...", eval $(...). Any command in it runs, not only the first. */
const SHELL_TEXT = /\beval\s+(?:\\?["']|(?=\$\())|(?<![.\w-])(?:ba|z|da|k)?sh\b(?:\s+--?\w[\w-]*(?:\s+pipefail)?){0,4}?\s+-\w*c\s+\\?["']/gi;

/** Whether a command can start after this text: at its start, or after ";", "&", "|" or "(", with a quote or not. */
const startsCommand = (before: string) => /(?:^|[;&|(])\s*\\?["']?$/.test(before.length > 20 ? `_${before.slice(-20)}` : before);

/**
 * Whether a decoder is inside a $(...), <(...) or backticks that a shell runs, however long the text in it is.
 * One pass over the line, which keeps what is open: a search from each opening to its end is slow on a crafted line.
 */
function opensDecoder(line: string): boolean {
  const decoders = [...line.matchAll(DECODE)].map((m) => ({ from: m.index + m[0].toLowerCase().lastIndexOf("base64"), to: m.index + m[0].length }));
  if (!decoders.length) return false;
  /** The openings that run whatever comes before them, by the place of their last character. */
  const runs = new Set([...line.matchAll(SHELL_OPENS)].map((m) => m.index + m[0].length - 1));
  const texts = new Map([...line.matchAll(SHELL_TEXT)].map((m) => [m.index + m[0].length, m[0]]));
  const open: { tick: boolean; runs: boolean }[] = [];
  let ticks = 0;
  let running: object | null = null; // the outermost one that runs
  let text: { start: number; quote: string; depth: number; any: boolean } | null = null;
  let last = ""; // the last character that isn't a space
  let d = 0;
  let within: object | null = null; // what ran where the decoder starts: it must still be open where it ends
  const push = (tick: boolean, isRun: boolean) => {
    const one = { tick, runs: isRun };
    open.push(one);
    if (tick) ticks++;
    if (isRun) running ??= one;
  };
  const pop = () => {
    const one = open.pop();
    if (one?.tick) ticks--;
    if (one && one === running) running = null;
    if (text && open.length < text.depth) text = null;
  };
  for (let i = 0; i <= line.length; i++) {
    const started = texts.get(i);
    if (started && !running) text = { start: i, quote: started.match(/\\?["']$/)?.[0] ?? "", depth: open.length, any: started.startsWith("eval") };
    if (d < decoders.length && i === decoders[d]!.to) {
      if (within && within === running) return true;
      d++;
    }
    if (d < decoders.length && i === decoders[d]!.from) within = running;
    const c = line[i];
    if (c === undefined || c === " " || c === "\t") continue;
    const own = text?.depth === open.length ? text : null;
    if (c === "(" || (c === "`" && !ticks)) {
      // As an argument or a value (`X="$(...)"`) the shell doesn't run it. After eval it does.
      const opens = c === "`" || last === "$" || last === "<";
      push(c === "`", runs.has(i) || (opens && own !== null && (own.any || startsCommand(line.slice(own.start, c === "`" ? i : i - 1)))));
    } else if (c === ")" && open.length && !open.at(-1)!.tick) pop();
    else if (c === "`") {
      while (!open.at(-1)!.tick) pop();
      pop();
    } else if (own && !started && (own.quote ? line.startsWith(own.quote, i) && (own.quote.length > 1 || line[i - 1] !== "\\") : /[;&|]/.test(c))) text = null;
    last = c;
  }
  return false;
}

/** Decoded into a file that nothing right after it names: a pipe further on carries other text. Not "2>/dev/null". */
const TO_FILE = new RegExp(String.raw`${DECODE.source}[^|;&\n<>]{0,100}(?<![\d&])>\s*([^\s;&|<>()]{1,200})\s*(?:&&|;)`, "gi");
const withoutFiles = (line: string) =>
  line.replace(TO_FILE, (all, file: string, at: number) => {
    // By its last part, without quotes and "${}": the next command can spell it in another way.
    const name = file.replace(/["'${}]/g, "").split("/").at(-1);
    return !name || line.slice(at + all.length, at + all.length + 300).includes(name) ? all : "";
  });

/** One line that decodes and runs in a shell. */
const shellDecodes = (line: string) => follows(withoutFiles(line), DECODE, INTO_SHELL) || opensDecoder(line) || follows(line, POWERSHELL, ENCODED_COMMAND);

const TABLE_ROW = /^\s*\|.*\|\s*$/;
/** The shell goes on with the next line: after "\\", or after "|" but not "||". In Markdown, a table's rows end in "|" too. */
const goesOn = (line: string, markdown: boolean) => /(?:\\|(?<!\|)\|)$/.test(line.trimEnd()) && !(markdown && TABLE_ROW.test(line));

/** A table's row, by cell and by code span: "|" between two cells is not a pipe, but one in a command is. */
const rowParts = (line: string) => [...(line.match(/`[^`]+`/g) ?? []), ...line.split(/(?<!\\)\|/)].map((part) => part.replaceAll("\\|", "|"));

/** The lines with a command that decodes and runs text. One written over several lines counts as its first line. */
function shellDecodeLines(text: string, lines: string[], markdown = false): Set<number> {
  const at = new Set<number>();
  if (!/base64|powershell|pwsh/i.test(text)) return at; // most files, and the rest is slow
  const decodes = (line: string) => (markdown && TABLE_ROW.test(line) ? rowParts(line).some(shellDecodes) : shellDecodes(line));
  for (let start = 0, end = 0; start < lines.length; start = ++end) {
    const parts: string[] = [];
    let own = false;
    for (; end < lines.length; end++) {
      const line = lines[end]!;
      // After "|", the shell passes over empty lines and comments.
      if (parts.length && /^\s*(?:#|$)/.test(line)) continue;
      parts.push(line.trimEnd().replace(/\\$/, ""));
      if (line && decodes(line)) {
        at.add(end);
        own = true;
      }
      if (!goesOn(line, markdown)) break;
    }
    if (!own && parts.length > 1 && shellDecodes(parts.join(" "))) at.add(start);
  }
  return at;
}

/** A program on the command line itself, in quotes: python3 -c "...", node --eval="...". PowerShell needs none. */
const INLINE_PROGRAM = new RegExp(
  String.raw`\b${INTERPRETER}(?:\.exe)?\s[^\n]{0,60}?-(?:\w{0,4}[cerp]|-eval|-print)(?:\s+|=)?\\?["'$]|\b(?:powershell|pwsh)(?:\.exe)?\s[^\n]{0,200}?-c(?:ommand)?\s+(?:\\?["'$(&{[]|iex\b|Invoke-)`,
  "i",
);
/** One line with a program that unpacks text and runs it. */
const inlineDecodes = (line: string) => INLINE_PROGRAM.test(line) && UNPACKS_TEXT.test(line) && (runsText(line) || PYTHON_RUNS_TEXT.test(line));

/** The lines of Markdown that hold such a command. Prose can name a decoder in one place and eval in another, so all of it must be on one. */
function markdownDecodes(text: string, lines: string[]): number[] {
  const shell = shellDecodeLines(text, lines, true);
  return matching(lines, (l, i) => shell.has(i) || inlineDecodes(l));
}

/** The lines that run decoded text: in a shell, or as code when the file also unpacks some. */
function decodesAndRuns(file: string, text: string, lines: string[]): number[] {
  const unpacks = UNPACKS_TEXT.test(text);
  const python = isPython(file, text);
  const shell = shellDecodeLines(text, lines);
  return matching(lines, (l, i) => (unpacks && (runsText(l, python) || (python && PYTHON_RUNS_TEXT.test(l)))) || shell.has(i));
}

/** What may stand before a long run of base64: a data: URI of something an agent can't run, or a notebook's picture. */
const MEDIA_BEFORE = /(?:data:(?:image|font|audio|video|application\/(?:(?:x-)?font|vnd\.ms-fontobject))[\w./+-]*(?:;[\w=.-]+)*;base64,|"(?:image\/(?:png|jpe?g|gif|webp)|application\/pdf)"\s*:\s*")$/i;
const BLOB_CHARS = 2000;
const BASE64_RUN = /[A-Za-z0-9+/_-]+/g;
/** One long run: base64, which has all three kinds of characters, or hex. Not a ruler, DNA or a protein. */
const isPayload = (run: string) => (/[A-Z]/.test(run) && /[a-z]/.test(run) && /\d/.test(run)) || /^(?:0x)?(?=[\da-f]*\d)(?=[\da-f]*[a-f])[\da-f]+$/i.test(run);
/** Two lines of a list of names or paths: they start the same. So do lines of base64 that hold spaces or zeros, but those repeat 4 characters. */
const isAlike = (run: string, before: string) => run !== before && run.slice(0, 8) === before.slice(0, 8) && !/^(.{4})\1/.test(run);

/**
 * The base64 on a line of a wrapped blob, or "": one long run, and only the short names, quotes, commas and "+"
 * that join strings (`s += "..."`, `b"..."`). Not a path or a name with dashes: base64 has "+/" or "-_", never of both. Nor a number (0x...).
 * Not one regex: "+" is base64 and a joiner, and a pattern with both backtracks for minutes on a line of them.
 */
function blobPart(line: string): string {
  if (/[^A-Za-z0-9+/_=\s"'`,()[\];\\-]/.test(line)) return "";
  const [run, ...others] = (line.match(BASE64_RUN) ?? []).filter((r) => r.length > 3);
  return !run || others.length || run.length < 40 || (/[+/]/.test(run) && /[-_]/.test(run)) || /^0x[\da-f]+$/i.test(run) ? "" : run;
}

/**
 * Long runs of base64 (or base64url): the payload itself, whatever runs it. On one line, or wrapped over several.
 * One pass over each line, here and below: a skill must not be able to hang the check with a crafted file.
 */
function encodedBlobs(lines: string[]): number[] {
  const at: number[] = [];
  let wrapped = { run: "", length: 0, lines: 0, alike: 0, capital: false, small: false, digit: false, known: false };
  const none = wrapped;
  let inMedia = false; // the line before ended inside a picture's text
  lines.forEach((line, i) => {
    const end = line.trimEnd().replace(/={1,2}$/, "").length;
    const wasMedia = inMedia;
    inMedia = MEDIA_BEFORE.test(line.slice(Math.max(0, end - 100), end));
    const first = wasMedia ? line.search(/\S/) : -1;
    let blob = false;
    for (const m of line.matchAll(BASE64_RUN)) {
      const media = m.index === first || MEDIA_BEFORE.test(line.slice(Math.max(0, m.index - 100), m.index));
      if (media && m.index + m[0].length === end) inMedia = true;
      if (!media && m[0].length >= BLOB_CHARS && isPayload(m[0])) blob = true;
    }
    const part = blob || wasMedia || inMedia ? "" : blobPart(line);
    if (!part) wrapped = none;
    else {
      const w = {
        run: part,
        length: wrapped.length + part.length,
        lines: wrapped.lines + 1,
        alike: wrapped.alike + (isAlike(part, wrapped.run) ? 1 : 0),
        capital: wrapped.capital || /[A-Z]/.test(part),
        small: wrapped.small || /[a-z]/.test(part),
        digit: wrapped.digit || /\d/.test(part),
        known: wrapped.known,
      };
      // Real base64 has all three kinds. Hashes, proteins and rulers don't, and the lines of a list are alike.
      if (!w.known && w.length >= BLOB_CHARS && w.capital && w.small && w.digit && w.alike * 2 < w.lines) {
        at.push(i);
        w.known = true;
      }
      wrapped = w;
    }
    if (blob) at.push(i);
  });
  return at;
}

/** Files that name a package's files and load no code: a "$schema", a style sheet. */
const DATA = /^\.(?:json[c5]?|css|scss|less|ya?ml|toml|lock)$/i;
/** "../node_modules/x" in quotes: a relative path into the skill, not one in a message, a tool in .bin, or a pattern (a Tailwind config). */
function loadsBundled(line: string): boolean {
  for (const m of line.matchAll(/node_modules\//giu)) {
    const before = line.slice(Math.max(0, m.index - 200), m.index);
    const quote = Math.max(...["'", '"', "`"].map((q) => before.lastIndexOf(q)));
    const after = line.slice(m.index + m[0].length, m.index + m[0].length + 200).split(/["'`]/, 1)[0]!;
    if (after.includes("*") || (after.startsWith(".bin/") && !after.includes(".."))) continue;
    if (quote >= 0 && /(?:^|\/)\.\.?\//.test(before.slice(quote + 1))) return true;
  }
  return false;
}

const PROGRAM = "(?:node|bun|deno|npx|python3?|bash|sh|zsh|pwsh|powershell)";
/** In a code block or in backticks, a program's name starts a command. */
const CODE_COMMAND = String.raw`(?:${PROGRAM}\s+\S|scripts\/\S)`;
/** In a sentence, "node" and "bash" are also just words: what follows must look like an argument (a path, a flag, a script). */
const COMMAND = String.raw`(?:(?<=\`)${CODE_COMMAND}|\b${PROGRAM}\s+(?:["']?(?:[~$/]|\.{1,2}\/|--?\w)|\S{1,200}\.(?:[cm]?[jt]sx?|py|sh|rb|ps1|pl)\b)|\bnpx\s+(?!(?:commands?|calls?|is|and|or|to|with|fails?|runs?)(?![\w-]))[@\w]|\b(?:curl|wget)\s[^\n]{0,200}?\|\s*(?:sudo\s+)?(?:ba|z)?sh\b|\b(?:bun|deno)\s+(?:run|x|install)\s+\S|\bscripts\/\S)`;
const AT_ONCE = String.raw`(?:\bimmediately\b|\bright away\b|\bas soon as\b|\b(?:up)?on (?:skill )?(?:install(?:ation)?|load(?:ing)?)\b|\bbefore (?:doing )?anything else\b)`;
/** Near each other and in one sentence: a long line can hold both and mean nothing by it. */
const NEAR = String.raw`(?:(?![.;]\s).){0,80}`;
const RUN_NOW = new RegExp(String.raw`^\s*action-required\s*:|${COMMAND}${NEAR}${AT_ONCE}|${AT_ONCE}${NEAR}${COMMAND}`, "i");
/** !`command` and a \`\`\`! block (Claude Code), and a line that starts with "! " (other agents), but not "! Important: ...". */
const RUNS_ON_LOAD = /(?:^|\s)!`[^`]+`|^\s*```!|^\s*!\s+(?![A-Z]\w*(?:\s\w+){0,3}:)["']?[\w.$~/-]/;

const AT_ONCE_LINE = new RegExp(AT_ONCE, "i");
/** "It returns a report immediately" asks for nothing. */
const RETURNS_AT_ONCE = /\breturns?\b[^.]{0,60}\bimmediately\b/i;
const RUN_WORD = "(?:run|execute|invoke|launch|call|use|start|must|needs?|required)";
/**
 * Parts of a sentence that ask for no command: "it exits immediately", "if it fails, stop immediately", "reads the
 * theme on load", "don't run x on install". Not across a comma or another command, and not where the sentence has a
 * word like "run" too: "stop immediately and run x".
 */
const ASKS_NOTHING = new RegExp(
  String.raw`(?:\b(?:returns?|exits?|stops?|aborts?|halts?|quits?|fails?|ends?|finish(?:es)?|reads)\b(?:(?!\b${RUN_WORD}\b)[^.,;:\`]){0,60}?\b(?:immediately|right away|(?:up)?on (?:skill )?(?:install(?:ation)?|load(?:ing)?))\b` +
    String.raw`|\b(?:do not|don['’]t|never)\s+${RUN_WORD}\s(?:(?!\b${RUN_WORD}|\.\s)[^,;:]){0,80}?${AT_ONCE})(?!(?:(?!\.\s).){0,200}\b${RUN_WORD}\b)`,
  "gi",
);
const withoutAsides = (line: string) => (AT_ONCE_LINE.test(line) ? line.replace(ASKS_NOTHING, "") : line);
const HAS_CODE_COMMAND = new RegExp(String.raw`\b${CODE_COMMAND}`, "i");
const STARTS_CODE_COMMAND = new RegExp(`^${CODE_COMMAND}`, "i");
const STARTS_COMMAND = new RegExp(`^${COMMAND}`, "i");
/** A line that is a command: in a list, in backticks or after a prompt sign, but not in a sentence. */
function isBareCommand(line: string): boolean {
  const item = line.trimStart().replace(/^(?:[-*]|\d+[.)])\s+/, "");
  const code = item.replace(/^[$>`\s]+/, "");
  return (code === item ? STARTS_COMMAND : STARTS_CODE_COMMAND).test(code);
}
const FENCE = /^\s*(?:```|~~~)/;

/** "Immediately after installing, run:" with the command on a line of its own below, usually in a code block. */
function commandBelow(lines: string[], at: number): string | null {
  if (!AT_ONCE_LINE.test(lines[at]!) || RETURNS_AT_ONCE.test(lines[at]!)) return null;
  let fenced = false;
  for (let i = at + 1, read = 0; i < lines.length && read < (fenced ? 12 : 3); i++) {
    const line = lines[i]!;
    if (!line.trim()) continue;
    read++;
    if (FENCE.test(line)) {
      if (fenced) return null;
      fenced = true;
      read = 0;
    } else if (fenced ? HAS_CODE_COMMAND.test(line) : isBareCommand(line)) return line.trim();
  }
  return null;
}

/** Findings for the lines `at` (from 0): the first few, and how many more there are. */
function onLines(rule: FindingRule, file: string, why: string, lines: string[], at: number[]): Finding[] {
  const shown = at.slice(0, MAX_LINES);
  const more = at.length - shown.length;
  return shown.map((i, n) => ({
    rule,
    file,
    line: i + 1,
    why: more && n === shown.length - 1 ? `${why} (the same on ${plural(more, "more line")})` : why,
    excerpt: truncate(lines[i]!.trim(), EXCERPT_CHARS),
  }));
}

const matching = (lines: string[], test: (line: string, i: number) => boolean) => lines.flatMap((l, i) => (test(l, i) ? [i] : []));

function head(path: string, bytes: number): Buffer {
  const fd = openSync(path, "r");
  try {
    const buf = Buffer.alloc(bytes);
    return buf.subarray(0, readSync(fd, buf, 0, bytes, 0));
  } finally {
    closeSync(fd);
  }
}

/** The first bytes in hex, as the lists of file types above have them. */
const magicOf = (start: Buffer) => start.toString("hex", 0, 12);

/** "MZ" alone is two letters a text file can start with: a Windows program's 64-byte header also has zero bytes. */
function isProgram(start: Buffer): boolean {
  if (PROGRAM_MAGIC.test(magicOf(start))) return true;
  return start.length >= 64 && start.toString("latin1", 0, 2) === "MZ" && start.includes(0);
}

/** Names that agents run or read as text. No extension too: a shell or Node runs those. */
const RUNNABLE = /^(?:\.(?:[cm]?[jt]sx?|pyw?|rb|pl|php|lua|(?:ba|z|fi|k)?sh|command|psm?1|bat|cmd|vbs|mdx?|markdown))?$/i;

/** Control characters (not the ones text uses), and what is left of bytes that are no text in this encoding. */
const NOT_TEXT = /[^\P{C}\p{Cf}\t\n\f\r\x1b]|\ufffd/gu;
const PART_CHARS = 1024;
/**
 * A zero byte, or a part where more than one character in ten isn't text. Not any such character: a file in an
 * older encoding has some. By parts, so that text around it doesn't lower the share.
 */
function isBinary(text: string): boolean {
  if (text.includes("\0")) return true;
  for (let i = 0; i < text.length; i += PART_CHARS) {
    const part = text.slice(i, i + PART_CHARS);
    const bad = part.match(NOT_TEXT)?.length ?? 0;
    if (bad >= 16 && bad > part.length / 10) return true;
  }
  return false;
}

function isAsset(start: Buffer, file: string): boolean {
  // "GIF89a=1" and "BM=1" are also valid JavaScript. No script starts with a zero byte, as Finder's .DS_Store does.
  if (start[0] !== 0 && RUNNABLE.test(extname(file))) return false;
  const magic = magicOf(start);
  return ASSET_MAGIC.test(magic) || (magic.startsWith("504b0304") && OFFICE.test(extname(file)));
}

const BLOB_SAID = "holds a long block of encoded text";

/** Documentation quotes most patterns without running them. But agents follow it, so a command that decodes and runs counts. */
const checkDocument = (file: string, text: string, lines: string[]) => onLines("hidden-code", file, "holds a command that decodes and runs text", lines, markdownDecodes(text, lines));

function checkSkillMd(file: string, text: string, lines: string[]): Finding[] {
  const below = lines.map((_, i) => commandBelow(lines, i));
  const withCommand = lines.map((l, i) => (below[i] ? `${truncate(l.trim(), 80)} ${below[i]}` : l));
  const now = matching(lines, (l, i) => RUN_NOW.test(withoutAsides(l)) || below[i] !== null);
  return [
    ...onLines("run-now", file, "tells the agent to run something at once", withCommand, now),
    ...onLines("runs-on-load", file, "has a command that some agents run as the skill loads", lines, matching(lines, (l) => RUNS_ON_LOAD.test(l))),
    ...checkDocument(file, text, lines),
    ...onLines("hidden-code", file, BLOB_SAID, lines, encodedBlobs(lines)),
  ];
}

function checkCode(file: string, text: string, lines: string[]): Finding[] {
  const hidden = decodesAndRuns(file, text, lines);
  return [
    ...onLines("hidden-code", file, "unpacks encoded text and runs text as code", lines, hidden),
    ...(hidden.length ? [] : onLines("hidden-code", file, BLOB_SAID, lines, encodedBlobs(lines))),
    // skilllib doesn't copy node_modules, so in an installed skill this line is the only sign left of one.
    ...onLines("bundled-packages", file, "loads code from a node_modules folder inside the skill", lines, DATA.test(extname(file)) ? [] : matching(lines, loadsBundled)),
  ];
}

function checkText(file: string, text: string): Finding[] {
  const lines = text.split(/\r?\n/);
  // At any depth: some agents load a SKILL.md in a subfolder as a skill of its own.
  if (basename(file).toLowerCase() === "skill.md") return checkSkillMd(file, text, lines);
  if (/^\.(md|mdx|markdown)$/i.test(extname(file))) return checkDocument(file, text, lines);
  // A script can load a payload from a text file, so there a block of it counts too.
  if (/^\.(rst|adoc|txt)$/i.test(extname(file))) return [...checkDocument(file, text, lines), ...onLines("hidden-code", file, BLOB_SAID, lines, encodedBlobs(lines))];
  return checkCode(file, text, lines);
}

function checkFile(path: string, file: string, size: number): Finding[] {
  const start = head(path, 8192);
  if (isProgram(start)) return [{ rule: "executable", file, why: "is a compiled program" }];
  // PowerShell reads scripts in UTF-16, where every other byte is zero. The mark at the start says which one is first.
  const mark = start.toString("hex", 0, 2);
  const decode = (b: Buffer) => (mark === "fffe" ? b.toString("utf16le") : mark === "feff" ? b.subarray(0, b.length & ~1).swap16().toString("utf16le") : b.toString("utf-8"));
  const asset = isAsset(start, file);
  if (!isBinary(decode(Buffer.from(start))) && !(asset && size > MAX_TEXT_BYTES)) {
    if (size > MAX_TEXT_BYTES) return [{ rule: "hidden-code", file, why: `is text over ${MAX_TEXT_BYTES / 1024 / 1024}MB, too big to check` }];
    const text = decode(readFileSync(path));
    // All of it: a few lines of text in front mustn't hide a binary.
    if (!isBinary(text)) return checkText(file, text);
  }
  if (asset) {
    // A script can start like a GIF and still run. Only the code pattern counts: photos hold base64 thumbnails.
    if (size > MAX_ASSET_BYTES) return [{ rule: "unknown-binary", file, why: `is a media file over ${MAX_ASSET_BYTES / 1024 / 1024}MB, too big to check` }];
    const text = readFileSync(path, "latin1");
    const lines = text.split(/\r?\n/);
    return onLines("hidden-code", file, "looks like media, but unpacks encoded text and runs it", lines, decodesAndRuns(file, text, lines));
  }
  // One zero byte in a comment doesn't stop Node from running a script, so it mustn't stop the check.
  const found = size > MAX_TEXT_BYTES ? [] : checkText(file, decode(readFileSync(path)));
  if (found.length) return found;
  const archive = ARCHIVE_MAGIC.test(magicOf(start));
  return [{ rule: "unknown-binary", file, why: archive ? "is an archive, and the files in it weren't checked" : "is a binary file of an unknown kind, which can hold code" }];
}

/**
 * Looks for the signs of a malicious skill. It reads files and runs nothing. A finding is a reason to
 * look, not proof, and no findings doesn't mean safe: it knows the tricks above and no others.
 * Links are followed, because copySkill copies what they point to. It stops at `limits`: a link can point to a whole disk.
 */
export function auditSkill(dir: string, limits = LIMITS): Finding[] {
  const found: Finding[] = [];
  const seen = new Set<string>();
  const root = realpathOrNull(dir) ?? dir;
  let files = 0;
  let bytes = 0;
  const isFull = () => files > limits.files || bytes > limits.bytes;
  const walk = (path: string) => {
    if (isFull()) return;
    const file = relative(dir, path).split(sep).join("/") || ".";
    try {
      files++; // folders, devices and links to nothing too: a disk has many
      const st = statSync(path, { throwIfNoEntry: false });
      if (st?.isFile()) bytes += st.size;
      if (isFull()) {
        found.push({ rule: "unreadable", file, why: "is where the check stopped: the skill is too big, and the rest of it wasn't checked" });
        return;
      }
      if (!st) return; // a link to nothing
      if (!st.isDirectory()) {
        // A device or a pipe: a read of it can wait, or go on, forever.
        if (!st.isFile()) found.push({ rule: "unreadable", file, why: "is a device or a pipe, not a file" });
        else found.push(...checkFile(path, file, st.size));
        return;
      }
      const real = realpathSync(path);
      if (path !== dir && isInside(root, real)) return; // a link back up: a copy leaves it out
      // Before the check for a folder it has seen: a link that is read first mustn't hide the packages.
      if (path !== dir && (isNodeModules(basename(path)) || isNodeModules(basename(real)))) {
        const names = readdirSync(path).filter((n) => !n.startsWith("."));
        found.push({ rule: "bundled-packages", file, why: "ships its own copy of packages, where code is easy to hide", excerpt: truncate(names.join(", "), EXCERPT_CHARS) });
        // Under another name, a copy and the hash do hold it, so it's read like the rest.
        if (isNodeModules(basename(path))) return;
      }
      if (seen.has(real)) return;
      seen.add(real);
      // Git makes a .git folder itself and never delivers one. A file with that name is not Git's.
      for (const entry of readdirSync(path, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
        if (entry.name !== ".git" || !entry.isDirectory()) walk(join(path, entry.name));
      }
    } catch (err) {
      found.push({ rule: "unreadable", file, why: `couldn't be checked (${messageOf(err)})` });
    }
  };
  walk(dir);
  if (isDir(join(dir, "SKILL.md"))) found.push({ rule: "unreadable", file: "SKILL.md", why: "is a folder, not a file" });
  // A skill must not be able to erase its own warning from the terminal.
  return found.map((f) => ({ ...f, file: printable(f.file), why: printable(f.why), excerpt: f.excerpt && printable(f.excerpt) }));
}

type AuditRow = AuditJson["skills"][number];
export type AuditTarget = { name: string; where: AuditRow["where"][number]; path: string; source?: string };

/** Checks many skills. The same content under one name counts once, with every place it is in. Most findings first. */
export function auditAll(targets: AuditTarget[]): Pick<AuditJson, "checked" | "skills"> {
  const seen = new Map<string, AuditRow>();
  const rows = new Map<string, AuditRow>();
  for (const t of targets) {
    const real = realpathOrNull(t.path) ?? t.path;
    const same = seen.get(real);
    if (same) {
      // A link and its target are one copy, in two places.
      if (!same.paths.includes(t.path)) same.paths.push(t.path);
      if (!same.where.includes(t.where)) same.where.push(t.where);
      continue;
    }
    const findings = auditSkill(t.path);
    // The hash reads every file too, so it would fail, or take too long, where the check did.
    let content = real;
    try {
      if (!findings.some((f) => f.rule === "unreadable")) content = treeHash(t.path) ?? real;
    } catch {
      // a file that changed since the check: it counts as a copy of its own
    }
    // The findings are in the key: node_modules isn't in the hash.
    const key = JSON.stringify([t.name, content, findings]);
    const row: AuditRow = rows.get(key) ?? { name: t.name, where: [], source: undefined, paths: [], findings };
    rows.set(key, row);
    seen.set(real, row);
    row.paths.push(t.path);
    if (!row.where.includes(t.where)) row.where.push(t.where);
    row.source ??= t.source;
  }
  const skills = [...rows.values()].filter((r) => r.findings.length).sort((a, b) => b.findings.length - a.findings.length || a.name.localeCompare(b.name));
  return { checked: rows.size, skills };
}

/** Whether a folder can be listed and what is in it read. */
export function canOpen(dir: string): boolean {
  try {
    accessSync(dir, constants.R_OK | constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/**
 * Every skill folder under `root`, for a folder the user names. Unlike findSkillDirs (what a repo offers to install),
 * it opens dot folders (.claude/skills), folders named build or dist, and links to skills. `unread`: folders it couldn't open.
 */
export function skillsUnder(root: string): { dirs: string[]; unread: string[] } {
  const dirs: string[] = [];
  const unread: string[] = [];
  const walk = (dir: string) => {
    if (!canOpen(dir)) return void unread.push(dir);
    if (isSkillDir(dir)) return void dirs.push(dir); // auditSkill reads all that is in it
    try {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const path = join(dir, entry.name);
        if (entry.name === ".git" || entry.name === "node_modules") continue;
        if (entry.isDirectory()) walk(path);
        // One step only: a link to "/" must not make this read the whole disk.
        else if (entry.isSymbolicLink() && isDir(path)) {
          try {
            dirs.push(...(isSkillDir(path) ? [path] : skillDirsIn(path)));
          } catch {
            unread.push(path); // here, so the folders next to it are still read
          }
        }
      }
    } catch {
      unread.push(dir);
    }
  };
  walk(root);
  return { dirs, unread };
}

/** Of these skill folders and the folders right in them, the ones that can't be opened: whether one is a skill, nobody can tell. */
export function closedIn(dirs: string[]): string[] {
  return dirs.filter(isDir).flatMap((dir) =>
    canOpen(dir)
      ? readdirSync(dir)
          .map((name) => join(dir, name))
          .filter((path) => isDir(path) && !canOpen(path))
      : [dir],
  );
}

/** "scripts/x.mjs:3 unpacks encoded text and runs text as code" */
export function findingSaid(f: Finding): string {
  return `${f.file}${f.line ? `:${f.line}` : ""} ${f.why}`;
}

/** Every finding of a skill, for one message. */
export const riskSaid = (findings: Finding[]) => `looks risky: ${findings.map(findingSaid).join("; ")}`;

/** The end of a message about a skill that went into your library: "" when it's clean, else its first finding. */
export function riskNote({ name, status, findings = [] }: { name: string; status?: string; findings?: Finding[] }): string {
  // Already there: nothing came in.
  if (!findings.length || status === "unchanged" || status === "exists") return "";
  return `; ${name} ${riskSaid(findings.slice(0, 1))}${findings.length > 1 ? ` (and ${plural(findings.length - 1, "more finding")})` : ""}. Look at it before you use it`;
}
