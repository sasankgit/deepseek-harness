---
kind: upgrade-guide
description: "Chrome DevTools MCP auto-connect shares one signed-in browser across the profile."
---

# Chrome auto-connect shares the browser across chats

English | [中文](guide.zh.md)

## Change

With `mode: autoConnect`, the Chrome DevTools MCP provider previously reserved the running Chrome instance for one Session. It now shares one MCP connection across chats in the profile. Chats can operate the same tabs and use Chrome's signed-in state.

The shared MCP server starts in the Harness working directory. Use an absolute path when saving a browser artifact to a specific Workspace.

## Migration

1. Keep `mode: autoConnect` in the provider's `cordis.patch.yml` entry to share the running Chrome instance. Select `mode: launch` for an isolated browser per chat or `mode: attach` with an explicit debugging `endpoint` for exclusive endpoint access.
2. With `autoConnect`, start a browser action in one chat and grant Chrome permission. Open a second chat and confirm it can use the Chrome tools while the first chat remains open.
