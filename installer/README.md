# 一键安装器 (Install-GitCommit.exe)

把 `/commit` 插件装进本机的 DeepSeek Harness (DSH), 装完在输入框输入 `/` 就能选到它.
**分享时只需要这一个 exe 文件** -- 插件内容已经内嵌在 exe 里, 不需要再带其它文件.

## 使用

1. 双击 `Install-GitCommit.exe`.
2. 勾选要安装的 DSH 配置 (默认勾选 `desktop` 和 `web`, 其它配置如 `acp` 默认不勾).
3. 点 **安装**, 看到 "安装完成" 后点确定.
4. **完全退出并重新启动 DeepSeek Harness**.
5. 在输入框输入 `/commit` 使用 (可先输入 `/commit --help` 查看参数).

对方机器需要已经安装 DSH, 并且**至少启动过一次** (这样才会生成 DSH 配置目录).

## 安装器做了什么

对每个选中的配置 (路径形如 `%USERPROFILE%\.dsh\profiles\<名称>`):

- 释放插件文件到 `%USERPROFILE%\.dsh\plugins\dsh-commit-tool\`
- 在配置的 `package.json` 里加入依赖 `file:../../plugins/dsh-commit-tool`
- 在 `dsh.profile.bundles` 里追加 `dsh-commit-tool` (已存在则不重复添加)
- 把插件复制到该配置的 `node_modules\dsh-commit-tool\`, 让加载器无需 pnpm 也能解析到
- 修改前先备份 `package.json.bak-<时间戳>`, JSON 会按 2 空格缩进重写

安装是幂等的: 重复运行只会刷新文件与依赖声明, 不会重复添加条目.
如果目标是一个目录联接 (pnpm link), 安装器只删除链接本身, 不会动链接指向的内容.

安装**不需要管理员权限**, 也不会修改 DSH 安装目录.

## 命令行

```powershell
# 静默安装到所有检测到的 DSH 配置, 退出码 0 表示成功
Install-GitCommit.exe /silent

# 日志位置 (静默模式)
%TEMP%\dsh-git-commit-install.log
```

`DSH_HOME` 环境变量存在时以其为准 (默认 `%USERPROFILE%\.dsh`).

## 卸载

两种方式, 任选其一:

- 在 DSH 的 **设置 > 插件** 里禁用或移除该 bundle (推荐).
- 手动删除: 从配置的 `package.json` 里去掉依赖与 `dsh.profile.bundles` 中的 `dsh-commit-tool`,
  再删除 `%USERPROFILE%\.dsh\plugins\dsh-commit-tool` 与该配置下的
  `node_modules\dsh-commit-tool`, 然后重启 DSH.

## 常见问题

| 现象 | 处理 |
|---|---|
| 提示 "未知发布者" | exe 未做代码签名, 点 "更多信息" -> "仍要运行". |
| 提示 "没有找到 DSH 配置" | 先启动一次 DeepSeek Harness, 让它生成 `%USERPROFILE%\.dsh\profiles`, 再运行安装器. |
| 重启后 `/` 菜单里没有 `/commit` | 在 设置 > 插件 里确认该 bundle 已启用; 仍不行就查看静默日志确认安装路径与 DSH 使用的 `DSH_HOME` 是否一致. |
| 双击没有任何反应 | 从 PowerShell 运行 `Install-GitCommit.exe /silent`, 然后查看 `%TEMP%\dsh-git-commit-install.log`. |

## 构建与验证

需要 Windows 自带的 .NET Framework 4.8 (含 `csc.exe`), 无需额外 SDK:

```powershell
powershell -ExecutionPolicy Bypass -File build.ps1
```

构建会打包仓库根目录下的包文件 (`index.js`, `cordis.patch.yml`, `package.json`, `icon.svg`,
`locale/`, `docs/`, README 与 LICENSE)、生成多尺寸图标 (16/24/32/48/64) 并编译成单个 exe.
脚本最后把 exe 的完整性级别设为 Medium: DSH 的工作目录是 Low integrity 沙箱目录,
.NET 会拒绝从该目录加载程序集, 不设这一步只能把 exe 复制到别处才能运行.

端到端测试使用临时 `DSH_HOME`, 不会碰真实配置:

```powershell
powershell -ExecutionPolicy Bypass -File test-installer.ps1
```

覆盖: 全新配置安装、重复安装幂等、旧 `link:` 依赖更新、目录联接不被破坏、无配置时报错、
GUI 构造, 以及 `package.json` 备份与格式化输出.

`Program.cs` 的隐藏参数: `/silent` (静默安装), `/gui-smoke` (打开界面后自动关闭),
`/render=<路径>` (把界面离屏渲染成 PNG, 用于检查排版).
