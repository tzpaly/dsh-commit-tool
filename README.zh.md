# dsh-commit-tool

[English](README.md) | 中文

在 DSH 的 `/` 菜单里加入一个 `/commit` 命令, 用于生成符合
[Conventional Commits](https://www.conventionalcommits.org/) 的提交信息文本.

**它只生成文本, 不会执行 `git commit`.**

## 功能

- **两种范围**: 默认只统计暂存区; `--all` 统计全部未提交改动 (已暂存, 未暂存与未跟踪文件).
- **Monorepo 单模块**: `--scope <path>` 把读取限制在一个模块或目录, 提交信息里的 scope 取该路径最后一段.
- **缺陷模板**: `--fix` 把 type 固定为 fix, 并要求在 body 里写一句成因.
- **引导式生成**: `--ask` 先读改动, 再逐个确认 type, scope 与补充说明, 最后才输出提交信息.
- **格式保证**: `<type>(<scope>): <subject>`; type 后必须是英文冒号加一个空格; 标题为英文祈使句且不超过
  50 个字符; 不使用中文括号, 中文冒号或中文逗号等全角符号.

## 用法

| 输入 | 结果 |
|---|---|
| `/commit` | 只统计暂存区改动 (`git diff --cached`), 生成通用提交信息. |
| `/commit --all` | 统计全部未提交改动: 已暂存, 未暂存 (`git diff HEAD`) 与未跟踪文件 (`git ls-files --others`). |
| `/commit --staged` | 显式指定只统计暂存区, 用于覆盖 `defaultMode` 配置. |
| `/commit --scope apps/web` | 只统计该路径或模块下的改动, 适合 Monorepo 单模块提交; scope 取该路径最后一段. |
| `/commit --ask` | 引导式生成: 先读改动, 再逐个确认 type, scope 和补充说明, 然后才输出提交信息. 也接受 `ask`, `guided`, `引导`, `问答`. |
| `/commit --fix` | 缺陷修复模板: type 固定为 fix, 标题写清场景与问题, 必要时补一段成因 body. 也接受 `fix`, `bug`, `修复`, `缺陷`. |
| `/commit help` | 显示用法 (也接受 `--help`, `-h`, `?`). |
| `/commit <补充说明>` | 任意其他文字会作为补充上下文, 例如 `/commit --all 只改了日志格式`. |

选项可以组合, 例如 `/commit --all --scope packages/api --fix 空指针`. 选项只在第一个自由文本之前生效,
之后的文字都当作补充上下文.

选择命令后按 Enter 执行. 命令本身不调用模型: 它把一条准备好的生成规范交给当前 Agent,
由 Agent 用自带 shell 工具读取 diff 并回复, 生成的提交信息就是下一条回复, 可直接复制使用.

## 安装

要求 DSH `>=0.2.2-rc.5 <0.3.0` (由 `engines.dsh` 校验).

- **本地目录**: Plugins > Add plugin, 选择本仓库根目录.
- **插件市场**: 在 Plugins 里打开 Experimental 的 Custom plugin indexes, 添加
  [market/](market/README.md) 里说明的索引地址, 然后在 Discover 里安装.
- **命令行**:

  ```sh
  dsh plugin --profile <name> add dsh-commit-tool@0.1.0
  ```

安装或更新后需要重启 DSH, 运行中的会话仍使用它启动时加载的模块版本.

## 配置

配置写在 profile 的 `cordis.patch.yml` (或插件行) 里:

```yaml
- id: commit-tool
  name: 'dsh-commit-tool'
  config:
    commandName: commit        # 命令名, 须为小写字母开头, 可含数字, 下划线, 连字符
    description: 生成 Conventional Commits 提交信息 (默认暂存区, --all 全部改动, --ask 引导式, help 看用法)
    defaultMode: staged        # 默认范围: staged 或 all
    extraGuidance: ''          # 追加到每次提示末尾的团队额外要求, 例如统一 scope 命名
    inputHint: '[--all] [--scope <path>] [--fix] [--ask] [help]'
```

`extraGuidance` 是调整团队规范最直接的位置, 例如写 `scope 取值限定为 api, web, db`.

## 引导式生成

`/commit --ask` 先读取改动, 然后用提问工具按顺序确认:

1. type: 根据实际改动给出 2 到 3 个候选, 推荐项标 **(推荐)** 并排在第一位.
2. scope: 给出 1 到 3 个从改动路径提炼的候选, 外加一个 "省略 scope".
3. 补充说明 (可选): 影响范围, 破坏性变更 (BREAKING CHANGE) 或关联 issue, 可以跳过.

回答完才输出最终提交信息, 自由文本回答会作为补充上下文. 与 `--fix` 同用时 type 固定为 fix, 只问后两个问题.
如果会话里没有提问工具, 会退化成一条纯文本消息一次列出全部问题.

## 限制

- 生成依赖 Agent 的 shell 工具 (`pwsh`/`bash`), 没有该工具的会话无法读取 diff.
- 每次调用增加一轮 Agent 请求; 注入的生成规范会作为一条用户消息出现在会话记录里.
- 命令只处理当前会话工作目录下的仓库; 不是 Git 仓库或所选范围没有改动时会回复
  `无法生成提交信息: <原因>`.
- `--scope` 需要一个已存在的路径, 不会自动向下查找子包.
- 修改本插件的 `index.js` 后需要重启 DSH 才会加载新的模块版本.

## 开发

- `installer/` 提供 Windows 单文件安装器: `build.ps1` 打包本仓库并编译 exe, `test-installer.ps1` 用临时
  `DSH_HOME` 做端到端测试. 详见 [installer/README.md](installer/README.md).
- `scripts/build-market-index.mjs` 生成格式 1 的市场索引 `market/index.json`.

## 许可证

[MIT](LICENSE) © 2026 tzpaly
