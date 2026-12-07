/**
 * `/commit` - generate a Conventional Commits message for the current Git change.
 *
 * The command generates text only: it never runs `git commit`. It supports two
 * ranges (staged only, or every uncommitted change), one path filter for a
 * single module of a monorepo, and the defect-oriented template. The prepared
 * instruction is handed to the receiving agent, which inspects the change with
 * its own tools and answers with the message.
 *
 * @module dsh-commit-tool
 */

import { randomUUID } from 'node:crypto'

export const name = 'commit-tool'
export const inject = ['commands']

const COMMAND_NAME = /^[a-z][a-z0-9_-]*$/
const MODES = new Set(['staged', 'all'])

/** Tokens that select the defect-oriented template when they lead the input. */
const FIX_WORDS = new Set(['fix', 'bug', 'bugfix', '修复', '缺陷'])

const USAGE = [
  '用法: /commit [选项] [补充说明]',
  '  --all             统计全部未提交改动 (默认只统计暂存区)',
  '  --staged          只统计暂存区改动 (默认)',
  '  --scope <path>    只统计该路径或模块下的改动, 例如 --scope apps/web',
  '  --fix             使用缺陷修复模板',
  '  --ask             引导式生成: 先确认类型, 范围和补充说明, 再输出提交信息',
  '  help, --help      显示本说明',
  '示例:',
  '  /commit help',
  '  /commit --ask',
  '  /commit --all --scope packages/api 只改了日志格式',
].join('\n')

const DEFAULTS = Object.freeze({
  commandName: 'commit',
  description: '生成 Conventional Commits 提交信息 (默认暂存区, --all 全部改动, --ask 引导式, help 看用法)',
  defaultMode: 'staged',
  extraGuidance: '',
  inputHint: '[--all] [--scope <path>] [--fix] [--ask] [help]',
})

/** Git commands that read the requested range, with the optional path filter. */
function readSteps(mode, scope) {
  const filter = scope === '' ? '' : ` -- ${scope}`
  const steps = []
  const push = (text) => steps.push(`${steps.length + 1}. ${text}`)
  if (mode === 'all') {
    push('运行 `git status --short` 查看全部未提交改动.')
    push(`运行 \`git diff HEAD${filter}\` 阅读已暂存与未暂存的改动.`)
    push(`运行 \`git ls-files --others --exclude-standard${filter}\` 列出未跟踪的新文件, 需要时直接读取这些文件的内容.`)
    push('如果仓库还没有首次提交 (HEAD 不存在), 改用 `git status --short` 与 `git diff --cached` 汇总改动.')
  } else {
    push('运行 `git status --short` 与 `git diff --cached --stat` 查看暂存区文件清单.')
    push(`运行 \`git diff --cached${filter}\` 阅读暂存区改动.`)
  }
  push('改动较大时 (超过约 15 个文件或 800 行) 先按 `--stat` 分组, 只细读关键文件, 跳过锁文件与生成产物, 并在说明里注明范围.')
  push('需要判断改动意图时读取相关源文件, 不要臆测.')
  push('如果无法生成 (不是 Git 仓库, 或所选范围内没有任何改动), 只回复一行: 无法生成提交信息: <原因>.')
  const lines = ['[读取变更]', ...steps]
  if (scope !== '') lines.push(`只处理路径 ${scope} 下的改动, 该路径之外的改动一律忽略.`)
  return lines.join('\n')
}

const FORMAT_RULES = [
  '[生成规则]',
  '- 结构: <type>(<scope>): <subject>',
  '- type 与 scope 之间用英文括号, 例如 feat(api); type 或 scope 之后必须是英文冒号加一个空格, 再接 subject, 例如 `feat(api): Add retry`; 没有 scope 时写成 `feat: Add retry`.',
  '- 禁止全角符号: 不得出现中文括号, 中文冒号, 中文逗号等, 分隔一律使用英文符号.',
  '- type 只能从 feat, fix, refactor, docs, test, build, chore, revert 中选择最贴合本次变更性质的一项.',
  '- scope 只保留一个最关键的受影响模块或文件名; 无法判断时省略括号; 指定了模块路径时, scope 取该路径的最后一段.',
  '- subject 用一句话说明做了什么, 达成什么结果, 不超过 50 个字符 (含空格), 以英文祈使动词开头 (Add / Fix / Update / Remove), 不用过去式.',
  '- 只写已完成且包含在本次变更中的内容, 不写计划语气, 思考过程或未完成事项.',
  '- 避免"优化""调整"等空泛词汇, 必须写明变更对象; 不写主观评价 (如"更好""更优雅").',
].join('\n')

const FIX_RULES = [
  '[生成规则]',
  '- 使用 fix 作为 type.',
  '- 标题只用英文: type 与 scope 为英文小写, subject 为英文祈使句 (首词大写, 如 Fix / Handle / Guard), 不用过去式.',
  '- subject 要明确指出在什么场景下修复了什么问题, 例如 `Fix null crash in order checkout`, 不超过 50 个字符 (含空格).',
  '- 标题后空一行写 body, 用 1 到 3 行说明缺陷成因 (哪个条件触发了错误结果); 没有把握时只写标题, 不要编造原因.',
  '- 禁止全角符号: 不得出现中文括号, 中文冒号, 中文逗号等, 分隔一律使用英文符号.',
  '- 只写已完成且包含在本次变更中的内容, 不写主观评价.',
].join('\n')

const OUTPUT_RULES = [
  '[输出要求]',
  '能生成时, 只输出最终提交信息本身: 不要解释, 不要 Markdown 代码块, 不要引号, 不要添加任何额外的前后缀或问候语.',
].join('\n')

/**
 * Detach and deep-freeze one user-role message.
 * Mirrors the identified, immutable shape the loop admits from its inbox.
 * @param {string} text - message text.
 */
function createUserMessage(text) {
  const block = Object.freeze({ type: 'text', text })
  return Object.freeze({
    id: randomUUID(),
    role: 'user',
    content: Object.freeze([block]),
    source: Object.freeze({ kind: 'user' }),
  })
}

/** Read one non-empty string config field. */
function stringOf(value, fallback) {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback
}

/**
 * Resolve the row's config into the values the command actually uses.
 * Invalid values fall back to the documented defaults instead of failing activation.
 * @param {unknown} config - the row's `config` object.
 */
function resolveSettings(config) {
  const source = config !== null && typeof config === 'object' ? config : {}
  const requestedName = typeof source.commandName === 'string' ? source.commandName.trim() : ''
  const commandName = COMMAND_NAME.test(requestedName) ? requestedName : DEFAULTS.commandName
  if (requestedName !== '' && commandName !== requestedName) {
    console.warn(`[git-commit-message] ignoring invalid commandName ${JSON.stringify(requestedName)}; using "${commandName}"`)
  }
  const requestedMode = typeof source.defaultMode === 'string' ? source.defaultMode.trim().toLowerCase() : ''
  return {
    commandName,
    description: stringOf(source.description, DEFAULTS.description),
    defaultMode: MODES.has(requestedMode) ? requestedMode : DEFAULTS.defaultMode,
    extraGuidance: typeof source.extraGuidance === 'string' ? source.extraGuidance.trim() : DEFAULTS.extraGuidance,
    inputHint: stringOf(source.inputHint, DEFAULTS.inputHint),
  }
}

/** Strip one pair of matching surrounding quotes from a path argument. */
function unquote(value) {
  const trimmed = value.trim()
  if (trimmed.length >= 2) {
    const first = trimmed[0]
    const last = trimmed[trimmed.length - 1]
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) return trimmed.slice(1, -1).trim()
  }
  return trimmed
}

/**
 * Parse the argument grammar owned by `/commit`.
 * Options are recognised only before the first free-text token, so a sentence
 * that happens to start with an ordinary word stays extra context.
 * @param {string} rawInput - text following the command name.
 * @param {'staged'|'all'} defaultMode - range used when no option names one.
 */
function parseInput(rawInput, defaultMode) {
  const parsed = { fix: false, guided: false, mode: defaultMode, scope: '', extra: '' }
  const raw = typeof rawInput === 'string' ? rawInput.trim() : ''
  if (raw === '') return parsed
  const tokens = raw.split(/\s+/u)
  for (let index = 0; index < tokens.length; index += 1) {
    const token = tokens[index]
    const lower = token.toLowerCase()
    if (lower === '--help' || lower === '-h' || lower === 'help' || token === '?') return { help: true }
    if (lower === '--all' || lower === '-a') {
      parsed.mode = 'all'
      continue
    }
    if (lower === '--staged' || lower === '-s') {
      parsed.mode = 'staged'
      continue
    }
    if (lower === '--fix' || lower === '-f') {
      parsed.fix = true
      continue
    }
    if (lower === '--ask' || lower === '--guided' || lower === '-q') {
      parsed.guided = true
      continue
    }
    if (lower === '--scope' || lower === '--path' || lower === '-p') {
      const value = tokens[index + 1]
      if (value === undefined || value === '' || value.startsWith('-')) {
        return { error: '--scope 需要一个路径, 例如 /commit --scope apps/web' }
      }
      parsed.scope = unquote(value)
      index += 1
      continue
    }
    if (lower.startsWith('--scope=') || lower.startsWith('--path=') || lower.startsWith('-p=')) {
      const value = unquote(token.slice(token.indexOf('=') + 1))
      if (value === '') return { error: '--scope 需要一个路径, 例如 /commit --scope=apps/web' }
      parsed.scope = value
      continue
    }
    if (parsed.extra === '') {
      if (FIX_WORDS.has(lower)) {
        parsed.fix = true
        continue
      }
      if (lower === 'ask' || lower === 'guided' || lower === '引导' || lower === '问答') {
        parsed.guided = true
        continue
      }
      if (lower === 'all') {
        parsed.mode = 'all'
        continue
      }
      if (lower === 'staged') {
        parsed.mode = 'staged'
        continue
      }
    }
    parsed.extra = tokens.slice(index).join(' ').trim()
    break
  }
  return parsed
}

/**
 * Questions the agent must resolve before writing the message in guided mode.
 * The type question is skipped when `--fix` already fixed it.
 * @param {boolean} fix - whether the defect template owns the type.
 */
function guidedSteps(fix) {
  const lines = [
    '[引导式生成]',
    '先按上面的步骤读取变更, 然后不要立刻输出提交信息; 用 ask_user_question 逐个确认, 一次只问一个问题.',
  ]
  let step = 0
  if (fix) {
    lines.push('type 已由 --fix 固定为 fix, 不再询问.')
  } else {
    step += 1
    lines.push(`${step}. 提交类型 (type): 根据实际改动给出 2 到 3 个候选, 推荐项放第一个并标注 (推荐), 每个选项写一句含义, 例如 feat 新增功能, fix 修复缺陷, refactor 重构, docs 文档.`)
  }
  step += 1
  lines.push(`${step}. 影响范围 (scope): 给出 1 到 3 个从改动路径提炼的候选, 另加一个 "省略 scope" 选项.`)
  step += 1
  lines.push(`${step}. 补充说明 (可选): 询问是否有影响范围, 破坏性变更 (BREAKING CHANGE) 或关联 issue 需要写进 body; 用户可以跳过.`)
  lines.push('用户回答后, 按回答和生成规则输出最终提交信息; 自由文本回答视为补充上下文.')
  lines.push('如果 ask_user_question 不可用, 用一条简短的纯文本消息一次性列出上面的问题, 等用户回复后再生成.')
  lines.push('不要重复提问, 不要问与提交信息无关的问题.')
  return lines.join('\n')
}

/**
 * Build the single instruction handed to the agent for one invocation.
 * @param {{ fix: boolean, guided: boolean, mode: 'staged'|'all', scope: string, extra: string, extraGuidance: string }} request
 */
function buildPrompt(request) {
  const target = request.mode === 'all' ? '全部未提交改动 (已暂存, 未暂存与未跟踪文件)' : '暂存区改动'
  const sections = [
    request.fix
      ? '请为这次缺陷修复生成一条提交信息 (commit message).'
      : `请根据${target}生成一条提交信息 (commit message).`.replace(')生成', ') 生成'),
    readSteps(request.mode, request.scope),
  ]
  if (request.guided) sections.push(guidedSteps(request.fix))
  sections.push(request.fix ? FIX_RULES : FORMAT_RULES)
  if (request.extra !== '') {
    sections.push(`[补充上下文]\n${request.extra}`)
  }
  if (request.extraGuidance !== '') {
    sections.push(`[团队额外要求]\n${request.extraGuidance}`)
  }
  sections.push(OUTPUT_RULES)
  return sections.join('\n\n')
}

/** Render one thrown value as the direct error text a user can act on. */
function failureText(error) {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Register the command for every composed command adapter.
 * @param {import('@deepseek-ai/cordis').Context} ctx - plugin context, exposing `commands`.
 * @param {unknown} config - the row's `config` object.
 */
export function apply(ctx, config) {
  const settings = resolveSettings(config)

  ctx.effect(() => ctx.commands.register({
    name: settings.commandName,
    description: settings.description,
    input: { hint: settings.inputHint },
    handler: (invocation) => {
      const parsed = parseInput(invocation.rawInput, settings.defaultMode)
      if (parsed.error !== undefined) {
        return { kind: 'error', text: `${parsed.error}\n${USAGE}` }
      }
      if (parsed.help === true) {
        return { kind: 'success', text: USAGE }
      }
      const text = buildPrompt({
        fix: parsed.fix,
        guided: parsed.guided,
        mode: parsed.mode,
        scope: parsed.scope,
        extra: parsed.extra,
        extraGuidance: settings.extraGuidance,
      })
      try {
        invocation.agent.followup(createUserMessage(text))
      } catch (error) {
        return { kind: 'error', text: `无法启动提交信息生成: ${failureText(error)}` }
      }
      const range = parsed.mode === 'all' ? '全部未提交改动' : '暂存区'
      const path = parsed.scope === '' ? '' : `, 路径 ${parsed.scope}`
      const template = parsed.fix ? '缺陷修复模板' : '通用模板'
      const flow = parsed.guided ? '引导式' : '一次生成'
      const next = parsed.guided ? '下一条回复会先向你确认几个问题' : '下一条回复即提交信息'
      return {
        kind: 'success',
        text: `已发送生成请求 (范围: ${range}${path}, ${template}, ${flow}), ${next}; 命令不会执行 git commit.`,
      }
    },
  }))
}
