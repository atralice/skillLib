<div align="center">

# ◆ skilllib

**Manage your agent skills like dependencies, or let your agents do it.**<br>
One library for all your skills. Each repo gets only the ones it needs,<br>
and every agent you use can see them.

[![npm](https://img.shields.io/npm/v/skilllib?color=8b9dff&label=npm)](https://www.npmjs.com/package/skilllib)
[![license](https://img.shields.io/badge/license-MIT-6bcb77)](LICENSE)
![node](https://img.shields.io/badge/node-%E2%89%A522-5eb8f7)
![agents](https://img.shields.io/badge/works%20with-Claude%20Code%20%C2%B7%20Cursor%20%C2%B7%20Codex%20%C2%B7%20Copilot%20%C2%B7%20Gemini%20%C2%B7%20OpenCode%20%C2%B7%20Zed%20%C2%B7%20Grok%20%C2%B7%20and%20more-c792ea)

```bash
npm install -g skilllib && skilllib agent-skill install
```

Then ask your agent: *"Which skills can you use here, and which of my global skills should only load in this repo?"*

<img src="docs/design/repo.svg" alt="skilllib: Places on the left, a repo's skills with their issues and uses, and the selected skill's fixes and actions below" width="100%">

</div>

---

## The problem

[Agent skills](https://code.claude.com/docs/en/skills) (folders with a `SKILL.md`) are one of the best ways to teach Claude Code, Cursor, Codex, Zed and Grok how *you* work. But they pile up quickly:

- **`npx skills add`** drops skills into `~/.agents/skills`.
- **Plugins** bring their own.
- **claude.ai** syncs a few more.
- **Your teammates** commit some to the repo.
- **You** copy folders into `~/.claude/skills` "just for now".

A few weeks later:

- **🌍 Global skills load everywhere.** Everything in `~/.claude/skills` or `~/.agents/skills` loads in **every repo, in every session**. Your agent reads the name and description of your Stripe skill while fixing Terraform in your infra repo. That costs context, and skills fire when they shouldn't.
- **👯 Duplicates.** The same skill arrives through `npx skills` *and* a plugin *and* a copy in the repo, and your agent sees it twice.
- **🙈 Each agent looks somewhere else.** Claude Code reads `.claude/skills`; Codex and Zed read `.agents/skills`; Cursor reads both. Grok reads `.grok/skills` and `.agents/skills`, and by default the Claude and Cursor folders too. The skills your team committed to `.agents/skills` are invisible to Claude Code.
- **🧟 Copies drift.** You improved a skill in one repo; the other five still have the old version.
- **🤷 No overview.** Which skills does this repo actually have? Where did each one come from? Is it committed, or only on my laptop? Does anyone use it?

Most agents can't turn off a global skill for just one repo. Claude Code can, but Cursor and Codex can't. **The only real fix is to stop using global skills and give each repo what it needs.**

## How skilllib fixes it

- **🤖 Your agents run it.** One small skill teaches Claude Code, Cursor, Codex, Zed and Grok to use the skilllib CLI. Ask them what's loaded here, what to add, what's out of date, or to move a global skill into the repos that use it. The commands agents use have `--json` output shaped for them, and they ask before changing anything.
- **📚 Your skills: one versioned library.** Every skill has a single master copy in `~/.skilllib/library`, and each change becomes a new version.
- **📦 Per-repo installs, pinned like dependencies.** Each repo lists its skills and versions in `skilllib.json`. `sync` reproduces them exactly, and `update` moves to the newest.
- **🤝 One copy, every agent.** skilllib puts one real copy in the repo and links it into whichever folders your other agents read.
- **🧹 Health: one list of what to fix.** Global skills you haven't decided about, skills loaded twice, duplicate copies, updates, broken links, each with its fix. For a global skill: move it to the repos that need it, keep it global, or delete it. Usage numbers and descriptions help you, or your agent, decide.
- **✓ Global on purpose.** Some skills belong everywhere. Mark them once and skilllib stops warning about them.
- **🔎 See everything in a repo:**
  - where each skill comes from (the repo, your library, global, a plugin, claude.ai…)
  - which agents load it
  - whether it's committed to git or gitignored
  - how often it was used
- **🖥 An app when you want to look yourself.** `skilllib` opens a terminal app with the same data and fixes, and can copy a review prompt for any agent.
- **🛟 Nothing is lost.** Your library keeps the skills you remove from a repo, and everything else skilllib removes goes to a backup you can restore with one key.

Everything runs locally: no server and no account. `skilllib install` and `skilllib search` are the exception: they talk to [skills.sh](https://skills.sh) and GitHub to fetch a skill.

---

## Quick start

It needs **Node.js 22+** and works on macOS and Linux. Windows support is newer: it uses directory junctions, so no admin rights are needed.

### With your agents

```bash
npm install -g skilllib
skilllib agent-skill install
skilllib install anthropics/skills@frontend-design
```

`skilllib agent-skill install` puts the `skilllib` skill where your agents look, in every repo (see [Use it from your agents](#use-it-from-your-agents)). Start a new agent session in any repo and ask away. `skilllib install` puts a skill in your library and, when you run it inside a repo, adds it there so every agent you use can see it. `skilllib search react` finds skills on [skills.sh](https://skills.sh). To load one in every repo, add `--global`.

### In the app

```bash
skilllib    # or: npx skilllib
```

On first run, skilllib asks two things:

1. **Which agents you use.** The ones installed on your machine are pre-selected. `skilllib harnesses` lists every one skilllib knows.
2. **Where your projects live**, e.g. `~/Projects`. It finds every git repo in there, and rescans each time it opens. Agent worktrees (`<repo>/.claude/worktrees/*`) aren't counted as projects.

Then a good first session looks like this:

1. **You land in Places, on the repo you're in.** `enter` opens its skills; `enter` again opens a skill's issues and actions.
2. **Open Health** to see everything worth fixing, in every repo and in your global skills: what `skilllib doctor` reports. **✦ Fix N issues automatically…** does the safe ones; the rest are your call, one at a time.
3. **Add skills** to a repo with **+ Add a skill…**, the top row of its list.

---

## Use it from your agents

`skilllib agent-skill install` puts a small `skilllib` skill in the global skill folders your agents read: one real copy (usually `~/.claude/skills` or `~/.agents/skills`) and a link in each of the others. This is the one skill that should be global, because it's about every repo. Upgrading skilllib keeps it up to date, and `skilllib agent-skill remove` takes it out. Agents use it from their next session.

Then ask in plain words. A few examples, with what the agent runs:

| Ask | The agent runs |
|---|---|
| *Which skills can you use here, and where does each come from?* | `status --json`, which Claude Code gets as the skill loads, so it answers in one step |
| *Which of my skills should this repo use?* | `list --json`, then reads the README and manifests, and gives a reason for each pick |
| *Which skills do I use most? Which ones never?* | `usage --json` (Claude Code usage only, so "never" is a hint) |
| *Move my global skills into the repos that actually use them.* | `usage --json` to see where each is used, then `global move <name> --to <repo>`, or `global keep <name>` for the ones you want everywhere |
| *Is anything broken or out of date? Fix it.* | `status --json` or `doctor --json`, then `doctor --fix` for the safe repairs and `apply <id> <choice>` for each decision you approve |
| *Add the skill from github.com/acme/skills to my library.* | `install acme/skills@<name> --json`. It downloads the repo, puts the skill in your library, and in a repo adds it here. `search <query> --json` finds a skill first |

The agent asks before it changes anything, unless you asked for that exact change. Anything skilllib removes can be restored: see [Backups](#backups).

---

## The app

### The screen

Three panes: **Places** on the left, a **list** on the right, and the **details** of what you select under it. Terminals under 80 columns get a tab bar instead of Places; under 30 rows, details open on `enter`.

| Place | What it shows |
|---|---|
| **Your skills** | Your library: master copies, versioned. Nothing here loads anywhere until you add it to a repo. |
| **Global** | Everything your agents load in *every* repo: yours, plus vendor skills (plugins, claude.ai, Cursor built-ins). |
| **Plugins** | Every plugin installed, on or off: what it brings, where it's installed, and how much its skills get used. Turn it on or off, update it, uninstall it, or replace it with library skills. |
| **Health** | What `skilllib doctor` reports, in every repo and in Global, each with its fix or choices. |
| **Projects** | Every repo found in your project folders. `◆` marks the one you're in; `✕` `⚠` its worst issue. |
| **Settings** | Your agents and the skilllib skill for them, your project folders, hidden repos, and backups. |
| **Help** | The keys and symbols. |

### Keys

| Key | Does |
|---|---|
| *type* | Filter the pane you're in. Word initials work too: `cfw` finds `cloudflare-workers`. |
| `↑` `↓` | Move |
| `enter` `→` | One pane deeper: Places → list → details. In the details, apply the selected fix or action. |
| `esc` `←` | One pane back (`esc` clears a filter first). In the details, `←` `→` move along a line of actions and `↑` `↓` between lines. |
| `space` | Apply the ★ recommended fix, or show the choices when it's your call; on a group, open or close it |
| `tab` | Next tab: All · Issues · Local · Global · Plugins · Vendor |
| `ctrl+r` | Read everything again from disk · `ctrl+c` quits |

### A repo

The list shows everything agents can use in the repo, one row per skill, even when it loads from several places:

| Column | Meaning |
|---|---|
| Source | `lib v2`: from your library · `repo`: the team's (committed to git, or in `.agents/skills` or `.grok/skills`) · `untracked`: only on this machine · `global` (`global ✓`: global on purpose) · `⧉ plugin` · `claude.ai` · `cursor` · `grok` |
| Uses | Claude Code uses in this repo, last 30 days |
| Issue | The worst of its issues; the details show them all |

**Related skills fold into one row**, here, in Global and in Your skills. skilllib groups them by the strongest signal it has: the same source (a plugin, an `npx skills` repo, claude.ai, Cursor), then folders you copied in the same minute (a whole set installed at once), then the same first word (`cloudflare-*`). `→` opens a group and `←` closes it; `enter` on an open group shows actions for all of it: move all to repos, keep all global, delete all, add all to repos, or a review prompt. A group you move together is recorded as its skills' origin, so it stays grouped in your library.

The top rows start something: **+ Add a skill…**, **✦ Fix N issues automatically…**, and **⋯ repo…** (open its folder, hide it from the list, copy a review prompt for its skills).

A skill's details show each issue with its fixes (★ is the recommended one; *your call* marks decisions, which are never applied automatically), then its other actions, how often it's used here, and where it loads from with its git state.

What skilllib flags:

| Issue | Fixes |
|---|---|
| **Repo and global copies** (a repo copy of a skill that also loads globally) | Stop loading it globally. Your call: that changes every repo, so it's offered only when no repo of yours that has or pins the skill would be left with only the global copy for an agent (otherwise the issue says who, and what to do first), and when the global copy is a version in Your skills. If you keep it global on purpose, remove the repo copies skilllib installed instead |
| **Also in a plugin** | Remove the plugin or turn it off, or turn it off in this repo only (`.claude/settings.local.json`, a local-only file git ignores), or remove your copy from this repo. Cursor ignores repo settings, so once the repo turns the plugin off, only turning the plugin off or removing it helps there |
| **Folder missing** · **No longer in your library** | Sync the project · copy it back into your library |
| **Not the pinned version** (the copy is another version from your library, e.g. after a pull) | Install the pinned versions (`sync`; a choice when the copies are committed) |
| **Out of date** · **Edited here** | Update every out-of-date skill in the repo (or one, from its *Update to vN* action) · save the edits as a new version, or discard them |
| **Not every agent can use it** | Add the links (links only; nothing is copied or moved). If git tracks a folder a link would go in, you choose whether git sees it |
| **Differs from your library** · **Not tracked** · **Not in your library** · **From npx skills** | Update your library from it, or replace it with your library's (the team's committed copy is only copied) · track it · import it · import it |
| **Unused 30 days** | Remove the ones skilllib installed from the repo |
| **Broken link** (in a repo) | Remove it (your call when git tracks the link). Next to a real copy it's tidy's: it points it at the copy where an agent needs that folder, and removes it otherwise |
| **Pinned version not in your library** | Install your newest (the folder is missing and your library has no copy of what skilllib.json pins) |
| **Broken link** · **Not reviewed** (global) | Remove the link · move it to repos, keep it global on purpose, or delete it (the row's actions) |
| **Not every agent can use it** (global) | Link it into that agent's global folder, e.g. a Codex skill in `~/.agents/skills` or `~/.codex/skills` gets a link in `~/.claude/skills` |

These are the issues `skilllib doctor` reports, with the same fixes and choices.

### Adding and removing skills

- **+ Add a skill…** searches your library. Tick several with `space` and add them in one go; a plugin's skills (e.g. ponytail and its `ponytail-*` commands) sit under one row that ticks or adds them all. Its last rows create a new skill (it opens in `$EDITOR`, and goes into the repo when you close it) or copy a prompt for an agent to write it.
- **Adding** copies the newest version into the fewest folders your agents read, and pins it (see [Personal or shared pins](#personal-or-shared-pins)). Agents pick it up in their next session. The layout matches `npx skills`' symlink option: the real copy lives in `.agents/skills`, which nearly every agent reads, and Claude Code gets a link. Grok reads `.agents/skills` and, by default, `.claude/skills`, so it never needs its own copy.
  - Claude Code, with or without Cursor or Grok: `.claude/skills/<name>`.
  - Cursor, Codex, Zed or Grok without Claude Code: `.agents/skills/<name>`.
  - Claude Code plus Codex or Zed: the copy goes in `.agents/skills`, with a link in `.claude/skills`. Claude Code only reads `.claude/skills`, and Codex and Zed don't read it.
- **Remove from repo** deletes that copy and its links; your library keeps it. When the copy itself sits where skilllib doesn't write (a skills folder that links out of the repo, or a file where the copy goes), it drops just the pin and leaves that copy as it is; a link in such a folder is left too, and said. In the app, an untracked copy goes to Settings › Backups instead (`skilllib remove` only removes skills skilllib manages). If you edited a tracked skill here, skilllib asks first, and the edits go to Settings › Backups.
- **The repo's own skills are never deleted by skilllib.** You can copy them into your library, or link them so every agent sees them.
- **Git-tracked folders:** if the repo commits the folder a link would go into (common for `.agents/skills`), the app asks once and remembers your yes for that repo (in `~/.skilllib/config.json`, `allowTracked`); on the command line, `--allow-tracked` allows it for that one command (doctor's *Add links everywhere* choice remembers it, as the app does). If you say no, it tells you which agents can't see the skill there. A skill whose copy git doesn't share (not committed, and not in a folder the repo commits) never gets a link in a committed folder: teammates would get a broken link.

### Personal or shared pins

A skill's pin goes in one of two places:

- **Your personal pins (`~/.skilllib/pins/`).** The default. One file per repo, matched by its `origin` remote, so every clone and worktree of the repo shares it. skilllib keeps the copies and links out of git through the repo's `.git/info/exclude` (only your clone; the repo's `.gitignore` doesn't change). Nothing shows up in `git status`. A repo that already has `skilllib.json` still gets new skills here.
- **`skilllib.json` in the repo (shared).** Only when you share a skill with the team: `skilllib add <name> --shared`, or *Pin it for the team* in the app. Commit it with the skill folders, and teammates get that skill.

In a git worktree (`git worktree add`, or an agent's `.claude/worktrees/<name>`), `add`, `install`, `update` and `remove` of a personal skill also change the repo's main checkout. Some agents load a worktree session's skills from the main checkout, so a copy only in the worktree would not load. The output says what changed there (`main` in `--json`). Edits in the main checkout's copy are kept, and so is a copy that git tracks there.

`--personal` moves a shared pin back to yours, without changing its version. A copy git already has can't become personal. A skill pinned in both places uses the repo's pin; doctor offers to drop yours (a choice: yours would keep the skill if the team unpinned it). The app tags a personal skill `personal v2`.

**On another machine:** keep `~/.skilllib/pins/` and `~/.skilllib/library/` in git (a dotfiles repo, say). Clone a repo there and run `skilllib sync`: your personal skills come back, out of git again. A repo without a remote keeps its pins by folder, so they stay on that machine until it gets one: adding a remote (or renaming it) keeps them. Only a repo's top folder can have personal pins, not a monorepo package's.

### Versions

Every change to a library skill becomes a new version, kept in `~/.skilllib/store`. Repos pin the version they use:

```json
{ "skills": { "stripe-payments": { "version": 2, "hash": "318bf4b94df4911c" } } }
```

| | Like | What it does |
|---|---|---|
| `skilllib sync` | `npm ci` | Installs exactly the pinned versions and restores missing ones, with the links skilllib.json records; it never rewrites skilllib.json. It never touches your edits (`--force` resets them, backing them up first). |
| `skilllib outdated` | `npm outdated` | Lists skills with a newer version |
| `skilllib update [name]` | `npm update` | Moves to the newest version |
| *Other versions…* in a skill's actions | `npm i x@1` | Pins any version, including older ones |

Edit a skill once in **Your skills** (Enter → *Edit SKILL.md*). Every repo that uses it then shows `v1 → v2` and can update.

### Global skills

<img src="docs/design/global.svg" alt="Global: everything that loads in every repo, with skills installed together folded into one group and actions for the whole group" width="100%">

**Global** lists everything that loads in every repo. Each of your global skills you haven't decided about is flagged **Not reviewed**, with three choices:

- **Move it to the repos that need it…**: tick the repos (the ones where Claude Code used it are pre-ticked). It goes into your library and those repos, and stops loading globally. If a repo commits a folder one of your agents needs a link in (often `.claude/skills`), skilllib asks before adding it there. From the command line: `skilllib global move <name>... --to <repo>...`.
- **Keep it global on purpose**: skilllib stops warning about it (also `skilllib global keep <name>`). The mark only records your decision; to undo it, pick **Stop marking it as global on purpose**.
- **Delete it**: it goes to Settings › Backups (also `skilllib global remove <name>`).

To load one of your library skills in every repo: `skilllib global add <name>`. It goes into the fewest global folders your agents read, and is marked as global on purpose.

When some of your agents can't see a global skill, that's a separate issue, **Not every agent can use it**. This happens, for example, with a Codex skill in `~/.agents/skills` or `~/.codex/skills`, which Claude Code doesn't read. Its choice, **Link it for Claude Code**, adds a link in `~/.claude/skills`, and nothing is copied or moved. Moving it to repos works for every agent too. For a skill you keep global on purpose, the link is the ★ fix.

Vendor skills (claude.ai, Cursor built-ins) are managed at their source: claude.ai's settings, or Cursor. A plugin's skills offer **Open *plugin* in Plugins**.

### Plugins

Plugins are a big part of what agents load (one plugin can bring dozens of skills), so they get their own place: one row per plugin, not per skill.

| Column | Meaning |
|---|---|
| Plugin | Its name; the details show `name@marketplace` |
| ✻ ⬡ | Claude Code or Cursor |
| Scope | `user` (every repo) · `project` / `local` and the repo it's installed in · `claude.ai` (synced from your account) |
| Brings | Its skills, and `+N` for the other kinds of things it brings: commands, agents, hooks, MCP servers |
| On | `on` · `off` · `?` for Cursor, which keeps that in its own database |
| Uses | Claude Code uses of its skills (`plugin:skill`), last 30 days. Your own skill by the same name is counted apart here; `skilllib usage` and `status` count both for the skill's name, so moving a skill out of a plugin keeps its history. Two installs of one plugin share a count |
| Issue | **Repeats N of yours** (a skill in your library or global folders) · **Unused 30 days** (on, ships skills, none used) · **Update available** (its marketplace has a newer version or commit) |

Every plugin issue is *your call*: turning plugins on or off, or updating them, changes code that runs in your sessions, so **Fix automatically** never does it.

The details list its skills with their uses, what else it brings, where it's installed and its version. Its actions:

- **Turn it on / off**: `skilllib plugin off <id>` and `skilllib plugin on <id>` (`name@marketplace`). That switches the copy that loads in every repo and leaves a per-repo install on. The same switch is `claude plugin enable|disable --scope <scope>`, run in its repo for a project or local install. A plugin synced from claude.ai is switched by its `"<name>@synced"` line in `~/.claude/settings.json`; so is any plugin when the `claude` command isn't available.
- **Update to vN**, when its marketplace (as Claude Code last fetched it) declares a newer version or commit: `claude plugin update`. If the marketplace asks to run a command, skilllib doesn't confirm it for you: it tells you to run the update yourself.
- **Uninstall**: `claude plugin uninstall --keep-data`, where it's installed. Settings › Backups reinstalls it, in the same repo for a project install.
- **Replace *plugin* with library skills…** copies all its skills into your library (grouped under the plugin), adds them to the repos you tick, and uninstalls the plugin. A plugin can't be half removed, so it's all its skills at once; the confirmation says what else it brings that goes too. If the `claude` command isn't available, skilllib turns the plugin off instead and tells you to finish with `/plugin uninstall`. Plugins synced from claude.ai can't be removed from here: skilllib copies their skills, turns the plugin off, and tells you to remove it on claude.ai.
- **Review prompt** for the plugin's skills, and **Open its folder**.

Cursor's plugins are listed read-only: Cursor doesn't record which plugins are on in a file skilllib can read, so turn them off in Cursor (Settings › Plugins). A repo's overview shows which plugins load there.

### Ask an agent to review your skills

Not sure what to keep? **Review prompt** puts a ready-to-paste prompt on your clipboard (also saved to `~/.skilllib/review-prompt.md`). For each skill, it includes:

- its description and SKILL.md
- how it was installed (plugin, `npx skills`, claude.ai, copied in…)
- which agents load it
- usage per repo
- duplicates
- your project list, so the agent can check each repo's stack

Paste it into Claude Code, Cursor, Codex or Grok. You get back **keep global / move to projects / delete / turn off at the vendor** for each skill, as a table plus JSON.

It's in every skill's actions, in a repo's **⋯** menu (all its skills), and at the top of Global (all your global skills).

### Duplicates

The same skill often reaches your agents more than once: a copy in `.claude/skills` *and* in `.agents/skills`, a global copy *and* a repo copy, a plugin *and* your skill. skilllib keeps **one real copy per skill, plus only the links your agents need**. **Health** lists each case with its fix, and the skill's row in a repo or Global shows it too. From the command line, `skilllib doctor` lists them and `skilllib tidy` fixes the folder ones.

| What it finds | What it does |
|---|---|
| Identical copies in several folders | Keeps one and turns the others into links where an agent needs that folder (and removes them where none does; a copy the repo commits always stays). In a repo, it keeps the committed copy. Globally, it keeps the one in `~/.agents/skills`. |
| Links no agent you use needs | Removes them. It keeps links that `skilllib.json` records, because teammates may use other agents. |
| **Copies that differ** | Shows which agent runs which copy (e.g. Claude Code and Cursor run `.claude`, Codex runs `.agents`), and lets you pick the one to keep. It's your call, so **Fix all** never does it. |
| Copies that differ behind a link (a link to another copy, in or out of the repo) | Reported only: skilllib never changes what a link points to. Make the copies the same, or remove the link. |
| A Claude Code plugin with the same skill | Your skill wins. skilllib copies the plugin's other skills into Your skills, then removes the plugin or turns it off (`claude plugin uninstall` / `disable`; a plugin only turned on in your settings, or synced from claude.ai, can only be turned off). If the plugin also brings MCP servers, hooks, agents or commands, turning it off is the default. When the overlap is in one repo, you can instead turn the plugin off only there (in its `.claude/settings.local.json`: Claude Code makes git ignore it when it writes it; without the `claude` command, skilllib writes the file itself and makes git ignore it), or remove your copy from that repo. If the repo commits its copy, it's the team's: skilllib never offers to remove it. A plugin that a repo's own `.claude/settings.json` turns on counts only in that repo. Cursor ignores repo settings: after a repo turns the plugin off, Cursor still lists both there, and only turning the plugin off or removing it changes that. |
| A Cursor plugin with the same skill | Reported only. Turn the plugin off in Cursor. |
| A repo copy of a skill you keep global | The repo copy is the extra one: remove it, or stop loading the skill globally after all. Claude Code runs the global copy anyway. |
| A repo's own skill that also loads globally | Stop loading it globally (when no agent in any of your repos would then lack it). The repo's copy is the team's, so skilllib never offers to remove it. |

- **It never moves a real copy.** `skilllib.json` is shared, so a move for your agents could break a teammate's.
- **It never adds links.** That's `skilllib link`, or the *Not every agent can use it* issue's fix.
- **It leaves committed files alone** unless you say so: Health asks first, and `skilllib tidy` needs `--allow-git`.
- **Cursor lists a skill once** even when it reaches it through several folders (tested September 2026). It runs the copy from the first of `.cursor`, `.claude`, `.codex`, `.grok`, `.agents` (seen in its app bundle, October 2026). It lists a plugin's copy and your copy separately.

### Backups

skilllib never really deletes anything you can't get back. What it removes goes to Settings › Backups (`skilllib restore`), and `enter` puts the folder back where it came from. A skill removed from a repo comes back as a folder; doctor then offers to track it again:
- removed library skills and untracked copies go to `~/.skilllib/trash`
- removed global skills go to `~/.skilllib/global-backup`
- copies replaced by a link go to `~/.skilllib/tidy-backup`
- local edits that `skilllib doctor` discards, or that `--force` overwrites (`add`, `update`, `sync`), go to `~/.skilllib/edit-backup`
- uninstalled plugins are listed too; restoring one reinstalls it, in its repo for a project install

---

## Where skills come from

A skill is a folder with a `SKILL.md`. These are all the places your agents load them from:

| Where | Examples | Who sees it |
|---|---|---|
| **The repo** | `.claude/skills`, `.agents/skills`, `.grok/skills`, `.cursor/skills`, `.codex/skills` | Agents working in that repo |
| **Subfolders** (monorepos) | `packages/web/.claude/skills`, `packages/api/.agents/skills` | Agents working in that folder. `skilllib status` lists them; skilllib never links, tracks or tidies them, since that would make them load repo-wide. A subfolder with its own `skilllib.json` is a project of its own: run skilllib there (scan finds repos, not subfolders). skilllib looks for subfolders up to five folders deep (`apps/web/packages/ui` is four) |
| **Global folders** | `~/.claude/skills`, `~/.agents/skills` (`npx skills add` installs here), `~/.codex/skills`, `~/.cursor/skills`, `~/.grok/skills` | **Every repo** |
| **Vendors** | Claude Code plugins (`/plugin`), claude.ai skills, Claude Code's bundled commands, Cursor built-ins and marketplace, Codex system skills and `/etc/codex/skills` (admin), Grok's bundled skills | Every repo (a repo's `.claude/settings.json` can turn a plugin on or off just there); only the vendor can remove them |
| **Your skills** | `~/.skilllib/library` | Nobody, until you add a skill to a repo |

### ✻ Claude Code · [docs](https://code.claude.com/docs/en/skills)

- **Where it looks.** When names collide, the first one listed wins:
  1. enterprise (managed settings)
  2. `~/.claude/skills` (`CLAUDE_CONFIG_DIR` moves it)
  3. `.claude/skills`, in the folder you start in and each parent up to the repo root
  4. claude.ai skills, from `~/.claude/skills/synced` (then they run only as `/anthropic-skills:name`)

  Some skills load next to these under their own name instead of competing:
  - nested `<subfolder>/.claude/skills`, once Claude touches a file there (as `/subfolder:skill`)
  - plugins (as `/plugin:skill`)
  - folders passed with `--add-dir`

  Your skill replaces a bundled command with the same name. Only direct child folders count, and links to skill folders work.
- It **doesn't read `.agents/skills`** (verified in its binary, October 2026). `claude import cursor` copies skills from there once; skilllib links them instead, so there is still one copy.
- **How it uses them.** Descriptions are always in context; the full `SKILL.md` loads on `/name` or when Claude decides it's relevant.
  - `disable-model-invocation: true`: only you can run it.
  - `user-invocable: false`: only Claude can.
- **Per-repo control.** `skillOverrides` in `.claude/settings.json` (`"off"`, `"name-only"`, `"user-invocable-only"`). It's Claude-only, so skilllib moves skills out of global instead of blocking them.

### ⬡ Cursor · [docs](https://cursor.com/docs/context/skills)

- **Where it looks.**
  - Project: `.agents/skills` and `.cursor/skills`, including nested ones, which apply only to files inside them.
  - Your home folder: `~/.agents/skills` and `~/.cursor/skills`.
  - For compatibility: `.claude/skills`, `.codex/skills`, `.grok/skills` and the same three in your home folder. The setting **Include Third-Party Plugins, Skills, and Other Configs** (on by default) turns these on, and it also imports your enabled Claude Code plugins. It always uses your home folder: `CLAUDE_CONFIG_DIR` and `CODEX_HOME` don't apply. skilllib still doesn't install into `.grok/skills` or tidy it for Cursor. That folder is where a team commits skills for Grok, and a copy that lives only there stays invisible to Cursor in skilllib.
  - Also marketplace plugins and Cursor's built-ins (`~/.cursor/skills-cursor`). Cloud Agents only see `~/.cursor/skills`.
  - It finds every `SKILL.md` up to 10 folders deep. It skips dot folders, `node_modules`, `dist` and `build`, and Codex's bundled skill names (like `skill-creator`) under `.codex/skills`.
- **How it uses them.** Descriptions decide relevance, and the full content loads on use; `/` runs one. `paths:` globs limit a skill to matching files, and `disable-model-invocation: true` makes it manual.
- **Same name in several folders.** It loads the skill once, from the first of `.cursor`, `.claude`, `.codex`, `.grok`, `.agents` (project before home folder). The claude.ai copies in `~/.claude/skills/synced` count as a different skill.
- **Limits.** There's no per-project switch for global skills.

### ◎ Codex · [docs](https://learn.chatgpt.com/docs/build-skills)

- **Where it looks.**
  - Project: `.agents/skills` in the working folder, its parents up to the repo root, and `.codex/skills`.
  - Your home folder: `~/.agents/skills`, and `~/.codex/skills` (`$CODEX_HOME/skills`). Codex's docs no longer list `~/.codex/skills`, but Codex still reads it for backward compatibility, and its built-in skill installer puts skills there (verified in its source, October 2026).
  - Also `/etc/codex/skills` (admin) and OpenAI's bundled skills in `~/.codex/skills/.system`.
  - It finds a `SKILL.md` up to 6 folders deep and skips dot folders. skilllib only lists direct children (`<folder>/<name>/SKILL.md`), which is where Codex's installer puts them.
  - It **doesn't read `.claude/skills`**, so Claude Code and Codex share no folder.
- **How it uses them.** Names and descriptions come first (about 2% of context); `SKILL.md` loads when used, and `$` picks one.
  - Same-name skills aren't merged.
  - `policy.allow_implicit_invocation: false` in `agents/openai.yaml` keeps a skill manual.
  - `[[skills.config]] … enabled = false` in `~/.codex/config.toml` disables one everywhere.

### ℤ Zed · [docs](https://zed.dev/docs/ai/skills)

- **Where it looks.** `<worktree>/.agents/skills` (trusted worktrees only) and `~/.agents/skills`, nothing else (verified in its source, October 2026). Only direct child folders count, and on a name collision the project's skill wins.
- **How it uses them.** The agent sees a catalog of names and descriptions; `/` or `@skill` runs one. Changes apply without a restart.

### ✶ Grok · user guide, Skills

- **Where it looks.** Higher priority wins, and the same name is kept once. A project folder beats a home folder. Inside each, the order is `.grok`, then `.agents`, then `.claude`, then `.cursor`. It walks from the working folder up to the repo root:
  1. `.grok/skills`, then `.agents/skills`, then `.claude/skills` and `.cursor/skills` (those two are on by default)
  2. `~/.grok/skills` (`GROK_HOME` moves `~/.grok`), then `~/.agents/skills`, then `~/.claude/skills` and `~/.cursor/skills`
  3. `~/.grok/bundled/skills` (a project or user skill with the same name overrides these)

  It also reads claude.ai skills under `~/.claude/skills/synced`. It does **not** read `.codex/skills`, and it ignores `CLAUDE_CONFIG_DIR`. Turn a compat folder off with `[compat.claude] skills` or `[compat.cursor] skills` in `~/.grok/config.toml` (`GROK_CLAUDE_SKILLS_ENABLED` / `GROK_CURSOR_SKILLS_ENABLED`). The order above was checked with `grok inspect` on Grok 1.0.41 (October 2026).
- **How it uses them.** The description decides relevance; `/name` runs one, and Grok can pick one itself. `disable-model-invocation: true` keeps it manual. Project skills in an untrusted folder are skipped.
- **Installs.** skilllib does not install into `.grok/skills` or `~/.grok/skills` (the one change it makes there is removing a broken link, when you choose to). Grok already reads `.agents/skills`, and `.claude/skills` while Claude compatibility is on, so the fewest-folder install reaches it. A skill your team committed in `.grok/skills` stays the repo's own: skilllib can copy it into your library and leaves that folder in place. Adding that library skill back writes a second copy in the usual install folder for your agents (see [Adding and removing skills](#adding-and-removing-skills)). Grok still runs the team's `.grok/skills` copy. Claude Code runs the library copy. With `[compat.claude] skills = false`, Grok stops reading `.claude/skills`; skilllib still counts that folder as visible to Grok.
- **Limits.** No per-repo switch for a global skill. Plugins (`~/.grok/plugins`) stay off until named in `~/.grok/config.toml`, and skilllib doesn't list them yet.

---

## Command line

Most of what the app does also works as a command, for your agents, scripts and CI. A few actions have no command of their own yet. Deleting a library skill and updating or uninstalling a plugin run only through `skilllib apply`, when `doctor` reports them. Pinning an older version is app-only.

```
skilllib                        open the app (prints `status` when piped)
skilllib install <source>...    install from skills.sh, GitHub, or a folder (owner/repo, owner/repo@name, a URL)
                                 in a repo, also adds them here; --global loads them in every repo; --all installs every skill in a repo
                                 a skill that looks risky is skipped; --allow-risky installs it
skilllib search <query>         search skills.sh

skilllib scan [folder...]       add project folders and scan them
skilllib folders [add|remove]   show or change project folders
skilllib harnesses [id...]      show or set your agents (skilllib harnesses lists them)

skilllib status                 this repo's skills, which agents load them, and issues
skilllib add | remove <name>    change this repo's skills
skilllib sync [--all]           install exactly the pinned versions
skilllib outdated [--all]       skills with a newer version
skilllib update [name...|--all] move to the newest versions (--all: every project)
skilllib link [--all]           make every skill here usable by all your agents
skilllib tidy [--all|--global]  one real copy per skill, plus only the links your agents need

skilllib list | show <name>     your library
skilllib import <dir>...        add skill folders to your library (--global: all your global skills); a repo that tracks that copy pins the new version
skilllib global [keep|unkeep]   your global skills; mark the ones you keep global on purpose
skilllib global add <name>      load a library skill in every repo
skilllib global remove <name>   stop loading a global skill everywhere (restore puts it back)
skilllib global move <name> --to <repo>   load a global skill only in those repos
skilllib new <name> [desc]      create a skill

skilllib projects               your projects and their skills
skilllib usage [--days N]       which skills Claude Code used (a plugin's copy counts for the skill's name)
skilllib check [--days N]        what loaded skills cost on every prompt, and which had no use
skilllib plugin off|on <id>      turn a Claude Code plugin off or on (it stays installed)
skilllib doctor [--fix]         find (and fix) problems
skilllib audit [name|folder...] look for signs of malware in your skills (--all: every project)
skilllib apply <id> [choice]    apply one problem's fix, or the choice you pick (ids from status or doctor --json)
skilllib restore [name]         put back something skilllib moved out (copies moved together come back together)
skilllib unhide <path>          show a hidden project again
skilllib ui                     open the app (only in a terminal)
skilllib agent-skill [install|remove]   teach your agents to use skilllib
skilllib --version
```

The repo commands (`status`, `add`, `remove`, `sync`, `outdated`, `update`, `link`, `tidy`) work in a git repo or a folder with `skilllib.json`, and never in your home folder: skills there would load in every repo. Elsewhere they stop with an error. `--all`, `tidy --global` and `status --json` work from any folder; outside a repo, `status --json` lists only the global skills.

Flags: `--personal` / `--shared` (for `add`: pin in your personal pins or in the repo's `skilllib.json`; see [Personal or shared pins](#personal-or-shared-pins)), `--force` (overwrite local edits, backed up to `~/.skilllib/edit-backup`), `--allow-tracked` (link into git-tracked folders, for that command only; skills git doesn't share are still left out), `--allow-risky` (for `install`: also install a skill that the check stopped), `--days N`, `--json`. For `tidy`: `--dry-run` (preview), `--allow-git` (also change committed files), `<name> --keep <folder>` (the copy that wins when copies differ).

A command exits 1 when it couldn't do all you asked: a skill skipped (not in the library, local edits in the way, or `install` found signs of malware), a folder that `audit` couldn't open, links git-tracked folders blocked, a link something else is in the way of (a file or another copy), an unknown `tidy` name or `--keep` folder, or (with `--all`, and `projects`) a repo left out because its `skilllib.json` can't be read. What it did do is still done, and listed. An unknown or misspelled flag is an error too, so a typo never runs silently. With `--json`, an error that stops a command prints `{"error": "…"}` on stdout as well as the message on stderr. The commands SKILL.md lists as messages-only print nothing on stdout otherwise: read their exit code.

Only one command at a time changes your skills. A command that changes something waits for another skilllib run to finish (two agents, or two worktrees). After 30 seconds it stops with an error and changes nothing: run it again. `status`, `list` and the other commands that only read never wait.

**`--json`** prints one line of JSON on stdout, for scripts and agents. Messages and warnings go to stderr. It works with `status`, `list`, `show`, `projects`, `outdated`, `usage`, `doctor`, `apply`, `add`, `remove`, `sync`, `update`, `import`, `global` (the listing, `keep`, `unkeep`, `add`, `remove` and `move`), `agent-skill`, `install`, `search`, `check`, `audit`, `plugin`, `link`, `tidy`, `restore` and `harnesses`. The output is shaped to keep agents fast and cheap:

- **`status --json`** answers everything about the repo in one call:
  - the repo's skills, with their source, version, state and git state
  - skills in subfolders (`nested`, e.g. monorepo packages), with their folder
  - the global skills, grouped by where they come from, with the plugins the repo's `.claude/settings.json` turns on or off
  - every problem skilllib found here, with its fix or choices and an id for `skilllib apply`
  - how often Claude Code used each skill here
  - the repo's top-level files

  Skills that share every attribute are grouped, and attributes at their usual value are left out.
- **`list --json`**: inside a repo, the library skills the repo already has (names only), and the others with a short description (its first sentence, or the start of it).
- **`add`, `remove`, `sync` and `update`** list each change, and (except `remove`) the folders it wrote to, so there's nothing left to check.

The `skilllib` skill runs `status` and `list` as it loads (in Claude Code), so an agent usually answers "which skills can you use here?" in one step.

**TypeScript types.** The package ships a type for each command's JSON (`StatusJson`, `ListJson`, `ChangesJson`, `DoctorJson`…). It has types only, no runtime API:

```ts
import { execFileSync } from "node:child_process";
import type { StatusJson } from "skilllib";

const status: StatusJson = JSON.parse(execFileSync("skilllib", ["status", "--json"], { encoding: "utf-8" }));
```

A field is only removed or changed in a major version.

## Files

| Path | What |
|---|---|
| `<repo>/skilllib.json` | Skills you shared with the team (`--shared`). **Commit it** with the skill folders. Absent until then |
| `~/.skilllib/pins/` | Your personal pins, one file per repo (by its remote). Keep it in git with your library to use them on other machines. |
| `~/.skilllib/library/` | Your skills (master copies). Worth putting under git. |
| `~/.skilllib/store/` | Every version of every skill, immutable |
| `~/.skilllib/config.json` | Your agents, project folders, hidden projects, skills you keep global |
| `~/.skilllib/projects.json` | Repos skilllib has seen. Rewritten only when that list changes |
| `~/.skilllib/usage-cache.json` | Parsed Claude Code transcripts, so the next `status` doesn't read them again. Safe to delete |
| `~/.skilllib/.lock/` | There only while a command changes something, so two runs don't write over each other. Safe to delete when no skilllib command is running |
| `~/.skilllib/trash/`, `global-backup/`, `tidy-backup/`, `edit-backup/` | Everything skilllib removed, restorable from Settings › Backups |
| `~/.skilllib/plugin-backup.json` | Plugins skilllib uninstalled (with their scope and repo), so Settings › Backups can reinstall them |
| `~/.skilllib/review-prompt.md` | The last review prompt you copied |
| `~/.claude/skills/skilllib/` | The skill that lets your agents use skilllib (`agent-skill install`) |

Environment variables: `SKILLLIB_HOME` moves `~/.skilllib`, `$VISUAL` / `$EDITOR` set the editor, `CLAUDE_CONFIG_DIR` is honored for Claude Code, `CODEX_HOME` for Codex, and `GROK_HOME` for Grok. Grok does not honor `CLAUDE_CONFIG_DIR`.

## FAQ

**Does it change my repos?** Only when you tell it to: adding, removing, linking or tidying a skill. That updates your `~/.skilllib/pins/` and the repo's `.git/info/exclude`, or `skilllib.json` when you share a skill with the team. It asks before linking a shared skill into a folder git tracks, and before tidy changes a committed file. It never deletes the only copy of a repo's own skill.

**Can I share skills with my team?** Commit `skilllib.json` along with the skill folders (`.agents/skills`, and `.claude/skills` if you use Claude Code). Or keep `~/.skilllib/library` in a git repo of its own (the rest of `~/.skilllib` is personal: config, backups, the version store), and run `skilllib import` on teammates' machines from a clone of it.

**Do I have to commit `skilllib.json`?** Only for a skill you shared with the team (`skilllib add <name> --shared`). Everything else stays in your personal pins, out of git. See [Personal or shared pins](#personal-or-shared-pins).

**Why does usage only count Claude Code?** It's the only agent whose transcripts skilllib reads. Grok keeps sessions under `~/.grok/sessions`, and Cursor doesn't keep them locally. Codex's format hasn't been tested yet. That's why "unused" is a strong hint, not proof.

**Can it download skills?** Yes: `skilllib install owner/repo`, `owner/repo@skill`, a skills.sh or GitHub URL, or a local folder. It puts the skill in your library and, in a repo, adds it here. `--global` loads it in every repo. `skilllib search <query>` searches skills.sh. A repo with many skills is listed until you name one or pass `--all`. Everything else skilllib does stays on this machine.

**Does it protect me from malicious skills?** Partly. In December 2026, attackers listed thousands of fake skills on skills.sh under the names of popular skills. The fake skills told agents to run malware. skilllib has three protections:
- **You choose the owner.** `skilllib install react` lists the matches and installs nothing. Attackers can fake names, order and install counts on skills.sh.
- **`skilllib install` examines each skill first.** It skips a skill that has a `node_modules` folder, a compiled program, an archive, an unknown binary file or a script that hides its code. It also skips a skill whose `SKILL.md` runs a command immediately or on load, and a skill that is too big to examine (more than 5,000 files and folders, or 128 MB). Some good skills do these things too. Read the findings first. If you trust the skill, use `--allow-risky`. `--force` does not turn this protection off. All other ways into your library (`import`, `global move`, `apply` and the app) show a warning, but they copy the skill.
- **`skilllib audit` examines the skills that you have.** This includes skills from plugins and `npx skills`. Your agent can run it and examine the findings.

skilllib reads the files and runs nothing. It finds common tricks, but not all of them. A skill with no findings can still be malicious. Install skills only from owners that you trust.

**What's not supported yet?**
- Grok plugins: they stay off until named in `~/.grok/config.toml`, and skilllib doesn't read that list yet.
- Turning off Cursor marketplace plugins: skilllib lists them and reports ones that duplicate your skills, but Cursor doesn't record which plugins are on in a file skilllib can read.
- Installing plugins from a marketplace: use `/plugin` in Claude Code. Plugins a repo's own `.claude/settings.json` turns on without installing them aren't listed in Plugins yet.
- Unloading a `npx skills` skill doesn't update that tool's lock file.

---

## Development

```bash
pnpm install
pnpm test && pnpm type-check && pnpm build   # tests run on bun
pnpm dev                                     # run from source
pnpm design                                  # render the TUI screens in docs/design
npm link                                     # use your checkout as `skilllib`
```

How the TUI is designed, and why: [docs/DESIGN.md](docs/DESIGN.md).

**Releasing:** automatic, with [release-please](https://github.com/googleapis/release-please). Don't edit `version` by hand.
1. Write commits (and PR titles) as [Conventional Commits](https://www.conventionalcommits.org/): `fix:` → patch, `feat:` → minor, `feat!:` or a `BREAKING CHANGE:` footer → major. `docs:`, `ci:`, `chore:`, `test:` and `refactor:` don't release.
2. After each merge to `main`, release-please keeps one PR, **chore(main): release X.Y.Z**, up to date with the next version and its `CHANGELOG.md`.
3. Merge that PR when you want to release. It tags `vX.Y.Z` and creates the GitHub release; CI then tests, builds and publishes to npm through [trusted publishing](https://docs.npmjs.com/trusted-publishers) (no token; provenance is automatic).

The earlier registry-server version (Next.js, Postgres, S3) lives on the `archive/registry-server` branch.

## License

[MIT](LICENSE) © Toni Tralice
