---
kind: upgrade-guide
description: "Chrome DevTools MCP 自动连接在整个 profile 中共享已登录的浏览器。"
---

# Chrome 自动连接跨对话共享浏览器

[English](guide.md) | 中文

## 变更

使用 `mode: autoConnect` 时，Chrome DevTools MCP 提供方原先将运行中的 Chrome 保留给一个 Session。现在，profile 内的对话共享一个 MCP 连接，可以操作相同的标签页并使用 Chrome 中的登录状态。

共享的 MCP 服务器在 Harness 的工作目录中启动。要将浏览器产物保存到指定 Workspace，请使用绝对路径。

## 迁移

1. 要共享运行中的 Chrome，在 `cordis.patch.yml` 的提供方配置中保留 `mode: autoConnect`。如需为每个对话启动隔离浏览器，选择 `mode: launch`。如需独占访问调试端点，选择 `mode: attach` 并指定调试 `endpoint`。
2. 在 `autoConnect` 模式下，通过一个对话操作浏览器并授予 Chrome 权限。保持该对话打开，再打开第二个对话，确认它可以使用 Chrome 工具。
