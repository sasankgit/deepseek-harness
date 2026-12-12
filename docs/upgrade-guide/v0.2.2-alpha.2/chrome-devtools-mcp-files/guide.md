---
kind: upgrade-guide
description: "Chrome DevTools requires page IDs and restricts browser file paths."
---

# Chrome DevTools browser file access

English | [中文](guide.zh.md)

## Change

The experimental Chrome provider uses Chrome DevTools MCP 1.15.0. Page-scoped calls require a numeric `pageId`. The server restricts file parameters to allowed roots, including résumé upload and screenshot paths. The Harness disables caller-provided JavaScript, including navigation scripts.

## Migration

1. Set `workspaceFileAccess: true` on the Chrome provider to use the Session's startup directory as the allowed root. Start the Session in the intended workspace before issuing browser calls. See the [provider configuration](../../../../packages/experimental/browser-use-chrome-devtools-mcp/README.md#use-this-package).
2. Resolve upload and capture paths within that directory. Get the current `pageId` with `list_pages` and include it in page-scoped calls. Verify upload confirmation and the saved capture path with a fixture file.
