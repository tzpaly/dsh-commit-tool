# dsh-commit-tool

English | [中文](README.zh.md)

A [DSH](https://github.com/deepseek-ai/deepseek-harness) plugin that adds a `/commit` command to the slash menu and
writes a [Conventional Commits](https://www.conventionalcommits.org/) message for the current Git change.

**It generates text only. It never runs `git commit`.**

## What it does

`/commit` hands one prepared instruction to the current agent, which reads the change with its own shell tools and
answers with the message. The reply is the commit message: copy it into `git commit`.

- **Two ranges**: staged only (default) or every uncommitted change (staged, unstaged and untracked files).
- **Monorepo scope**: `--scope <path>` limits reading to one module or directory, and the commit scope is taken from
  that path's last segment.
- **Defect template**: `--fix` fixes the type to `fix` and asks for a short cause in the body.
- **Guided mode**: `--ask` reads the change, then asks for the type, the scope and optional notes one question at a
  time before writing the message.
- **Format guarantees**: `<type>(<scope>): <subject>`, an English colon plus one space after the type, an English
  imperative subject of at most 50 characters, and no full-width punctuation anywhere.

## Usage

| Input | Result |
|---|---|
| `/commit` | Summarize the staged change (`git diff --cached`). |
| `/commit --all` | Summarize every uncommitted change (`git diff HEAD` plus untracked files). |
| `/commit --staged` | Force the staged range, overriding `defaultMode`. |
| `/commit --scope apps/web` | Limit reading to that path; the message scope becomes `web`. |
| `/commit --ask` | Guided flow: confirm type, scope and notes first. Aliases: `ask`, `guided`, `引导`, `问答`. |
| `/commit --fix` | Defect template with `type` fixed to `fix`. Aliases: `fix`, `bug`, `修复`, `缺陷`. |
| `/commit help` | Print usage (also `--help`, `-h`, `?`). |
| `/commit <note>` | Extra free text becomes additional context. |

Options combine until the first free-text token, for example
`/commit --all --scope packages/api --fix 空指针`.

## Install

Requires DSH `>=0.2.2-rc.5 <0.3.0` (checked through `engines.dsh`).

**From a local directory** — Plugins > Add plugin, then pick this folder.

**From the plugin market** — enable *Custom plugin indexes* (Experimental), add the index URL from
[market/](market/README.md), then install from Discover.

**From npm**:

```sh
npm install -g dsh-commit-tool   # or let DSH install it
dsh plugin --profile <name> add dsh-commit-tool@0.1.0
```

Restart DSH after installing or updating the plugin: an already-running session keeps the module generation it loaded.

## Configuration

Configure the row in your profile's `cordis.patch.yml`:

```yaml
- id: commit-tool
  name: 'dsh-commit-tool'
  config:
    commandName: commit      # lowercase, digits, _ and - allowed
    description: 生成 Conventional Commits 提交信息 (默认暂存区, --all 全部改动, --ask 引导式, help 看用法)
    defaultMode: staged      # staged | all
    extraGuidance: ''        # team rules appended to every prompt
    inputHint: '[--all] [--scope <path>] [--fix] [--ask] [help]'
```

`extraGuidance` is the right place for team conventions, for example
`scope 取值限定为 api, web, db`.

## How the guided flow works

`--ask` reads the change first, then asks three questions through the session's question tool:

1. **type** — two or three candidates derived from the diff, the recommended one marked and listed first.
2. **scope** — one to three candidates derived from the changed paths, plus an option to omit the scope.
3. **notes (optional)** — impact, `BREAKING CHANGE`, or a related issue.

The message is written only after the answers. Free-text answers are treated as extra context, `--fix` skips the type
question, and a session without the question tool falls back to one plain-text message listing every question.

## Limits

- Reading the diff needs the agent's shell tool (`pwsh`/`bash`); a session without it cannot use the command.
- Every run adds one agent turn, and the prepared instruction appears in the session as a user message.
- Only the repository under the session working directory is handled. Outside a repository or with an empty range, the
  reply is `无法生成提交信息: <原因>`.
- `--scope` needs an existing path; it does not discover nested packages.
- Editing `index.js` requires a DSH restart before the new module generation loads.

## Development

- `installer/` builds a single-file Windows installer that embeds this package (`build.ps1`) and tests it end to end
  against throwaway `DSH_HOME` directories (`test-installer.ps1`).
- `scripts/build-market-index.mjs` generates the format-1 market index in `market/index.json`.
- Tests and builds are documented in [installer/README.md](installer/README.md).

## License

[MIT](LICENSE) © 2026 tzpaly
