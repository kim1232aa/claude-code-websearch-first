# Claude Code WebSearch First

一个 Claude Code 插件：在模型使用其他工具前，先围绕当前用户最新问题完成相关网络搜索。

它不是“随便搜一个网页就算完成”。插件会明确提醒模型从最新用户消息里提取核心目标、对象、技术名词、版本和约束，生成能直接帮助回答当前问题的查询；允许翻译和同义词，但禁止为了过门禁而随机搜索无关技术、框架或官方文档。

## 功能

- `session`：每个会话先搜索一次，默认模式。
- `prompt`：每个新问题重新搜索。
- `strict`：当前版本等同 `prompt`。由于 Claude Code 内置安全插件会跳过用户层 `classic.Stop` hook，暂时不提供“没搜索不能结束回答”的硬拦截。
- `soft`：只提醒，不拦截工具。
- `off`：关闭门禁。
- 支持原生 `WebSearch`、`websearchmcp`、`web_search` 和 `web-search` MCP 工具。
- `ToolSearch select:WebSearch` 只用于加载搜索工具，不会提前标记为搜索完成；必须真正调用搜索工具成功后才会放行其他工具。

## 安装

```powershell
claude plugin marketplace add https://github.com/kim1232aa/claude-code-websearch-first.git
```

```powershell
claude plugin install websearch-first@claude-code-websearch-first --scope user
```

安装后新开 Claude Code 会话，或者执行：

```text
/reload-plugins
```

## 使用

查看当前模式：

```text
/websearch-first status
```

切换模式：

```text
/websearch-first mode session
/websearch-first mode prompt
/websearch-first mode strict
/websearch-first mode soft
/websearch-first mode off
```

## 本地开发

```powershell
claude --plugin-dir .\websearch-first
```

修改插件后可以重新加载：

```text
/reload-plugins
```

## 验证

```powershell
claude plugin test .\websearch-first
claude plugin validate .
```

## 当前限制

Claude Code 2.1.353 的内置 `cc-plugin-sec-default` 会跳过用户层 `classic.Stop` hook，因此 `strict` 暂时只能提供和 `prompt` 一样的“每个问题先搜索”工具门禁，不能硬性阻止模型直接结束回答。
