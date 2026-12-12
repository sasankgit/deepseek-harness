---
kind: upgrade-guide
description: "Chrome DevTools 要求页面 ID 并限制浏览器文件路径。"
---

# Chrome DevTools 浏览器文件访问

[English](guide.md) | 中文

## 变更

实验性 Chrome 提供方使用 Chrome DevTools MCP 1.15.0。针对页面的调用必须提供数字 `pageId`。服务器将文件参数限制在允许的根目录内，包括简历上传和截图路径。Harness 禁用调用方提供的 JavaScript，包括导航脚本。

## 迁移

1. 在 Chrome 提供方中设置 `workspaceFileAccess: true`，以 Session 的启动目录作为允许的根目录。发出浏览器调用前，在目标工作区启动 Session。参见[提供方配置](../../../../packages/experimental/browser-use-chrome-devtools-mcp/README.zh.md#use-this-package)。
2. 将上传和捕获路径解析到该目录内。通过 `list_pages` 获取当前 `pageId`，并在针对页面的调用中传入。使用测试文件核验上传确认和捕获文件的保存路径。
