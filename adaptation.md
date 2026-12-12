# Adapting DeepSeek Harness to Codex job-application traces

The Windows Web launcher accepts `-JobApplication`. With the existing local Web profile and Chrome remote debugging enabled, run `./Start-Harness.ps1 -JobApplication`. Create a Session in the application workspace with the default **Job application** preset. It supplies the foreground PowerShell queue call, `ask_user_question`, and earlier compaction. The Chrome overlay adds posting screenshots and permits file arguments under the Session's startup directory. Disconnect the browser before creating a fresh Session for a different posting. The workflow hands off final review and submission to the user.

Run `node scripts/audit-application-training.mjs` to compare the files in `automation_trainingjsonl` with the pinned Chrome DevTools MCP catalog and the preset's allowlist. It reports aggregate tool availability, argument-key compatibility, call/result pairing, recorded path rebinding, and queue-call coverage. A failing audit identifies examples that need adaptation or missing queue coverage. It reads the original JSONL without modifying or exporting it.

The keyless Web queue test checks the model-facing PowerShell schema and its paired result from a synthetic workspace. The six reference files contain 32 curated examples and no PowerShell queue targets. Seven examples contain calls outside the preset's browser allowlist.

The local LM Studio and ngrok Qwen routes set `omitImplicitMaxTokens: true` and leave model-level `maxTokens` unset. Their servers choose the conversation output limit. Restart Harness to load the adapter change.

The sections below record the original observations and the remaining deployment and training checks.

## Diagnose the 27B queue-execution loop first

The reported run repeatedly wrote check_pending.py even after being told to execute the existing helper. The UI showed successful Write calls and no shell execution. This establishes a tool-selection failure in that run. The transcript cannot establish whether a usable shell tool was advertised to the model, whether the fine-tune preferred Write, or whether a provider or dispatch problem intervened.

### P0 · Prove the deployed tool path

1. In a fresh session rooted at the application workspace, ask the model to run python sql_db/applications.py pending once and summarize stdout without editing files. Capture a redacted diagnostic containing the resolved tool names and parameter schemas from the actual outbound model request, the first structured tool call, its dispatch outcome, and the tool result returned to the model. Keep candidate and credential data out of diagnostics.
2. Verify the Windows PowerShell capability and its execution backend are both available to this session. Repository support for pwsh does not prove that the merged profile advertises it to the model. If the tool is absent, fix profile composition or tool filtering first. If the model requests it and dispatch fails, fix registration, working directory, Python availability, or permissions based on the returned error.
3. Compare the stock instruct checkpoint and the fine-tuned checkpoint with identical prompts, tool definitions, model serving configuration, and fresh sessions. Test the provider directly with a small tool schema as well as through Harness. If direct tool calling works but Harness dispatch does not, inspect protocol translation and tool-result ordering. If stock succeeds and the fine-tune fails, inspect the training projection and loss mask. If both fail directly, verify the exact checkpoint, server chat template, tool-call parser, and streaming assembly before retraining.
4. Verify the actual loaded model and effective model context limit. The local Web patch routes to provider ngrok-qwen under the alias qwen3.8-27b and declares a 90,000-token window. The alias does not establish the upstream checkpoint or server limit. The 35B / 44k section below is a separate planning example. Start compact and measure with the resolved tokenizer.

### P1 · Fix the application tool interface and recovery

- Make the queue read an explicit first operation. Either expose a narrow, read-only pending-queue tool that invokes the existing helper from the verified workspace, or expose the deployed shell schema and teach the model the exact call. Return structured rows or stdout with exit status. Keep the queue empty, successful nonempty, and command failure outcomes distinct. Leave applications.py untouched for a status check.
- Keep the job-action surface small. Prefer explicit queue, trace, evidence, and browser operations over a generic Write workflow. Use the existing append helper over stdin or a unique scratch file when needed. After a changed-file conflict, refresh the evidence and retry only when authorized with a fresh revision or a different valid action. During read-only queue checks, exclude file-writing tools if the profile supports it.
- Check whether the existing repeat-tool-reminder is active. It is advisory and detects identical calls, so it can miss writes that differ only in content. Add a workflow-level no-progress stop for repeated writes to the same path, repeated stale-file conflicts, or repeated calls that leave the same queue or application step unchanged. A read-only queue check that cannot execute should report its blocker without creating a replacement script.
- Capture the model-facing Chrome MCP tool list for this profile and normalize training names and arguments to it. Record applicable control/ guidance in the episode. Keep the employer, job, page, and approval checks on submission and tab cleanup.

### P2 · Repair training coverage and add replay gates

- Count usable assistant tool-call targets after filtering, rendering, masking, and truncation. The inspected job-application examples contained browser calls under three naming conventions and no shell calls. The input file count alone cannot show how many relevant supervised actions were learned.
- Add examples for the deployed queue tool or shell call, its stdout, empty results, failures, and the transition to opening the first verified posting. Include recovery from a missing tool and a stale-file conflict. Use the same runtime tool definitions and result structure in training and inference. Keep raw traces and private values out of the training projection, and confirm assistant tool-call tokens are included in the loss mask.
- Hold out whole applications and at least one queue-failure case. A queue smoke test passes only when it reports the result from the existing helper with zero filesystem writes. An end-to-end replay should also verify no browser call for an empty queue, bounded recovery, the correct posting for a nonempty queue, final approval before submission, and preservation of unrelated tabs after cleanup.

Local references: [Web profile](.dsh/profiles/web/cordis.patch.yml), [repeat tool reminder](packages/guard/repeat-tool-reminder/README.md), and [training workflow](../dev-stuff/auto-job-applier/train/README.md).

## Browser tools and observations

| Area | Codex capture and JSONL | DeepSeek Harness and adaptation |
| --- | --- | --- |
| Chrome MCP version | The Grab and Razer captures used Chrome DevTools MCP 1.15.0. | The provider pins 1.9.0. Pin a tested version for the application profile and compare the actual `tools/list` capabilities, inputs, and outputs before mapping calls. |
| Tool names | Grab and Razer use raw names such as `take_snapshot` and `click`. Enzo uses names such as `mcp_chrome_devtools_take_snapshot`. | Harness registers names such as `mcp__chrome-devtools-mcp__take_snapshot`. Choose the model-facing names for the profile and map the recorded forms to the same tools. Preserve the appropriate tool name and call ID in the result pairing. |
| Arguments | Calls carry JSON-encoded arguments. Newer examples address pages explicitly with `pageId`. Enzo includes `toolSummary`, `bringToFront`, and `includeSnapshot` on relevant calls. | Decode arguments once. Keep summaries as descriptive metadata. Check the deployed schema for each tool and forward compatible fields. Adapt page targeting and snapshot inclusion explicitly when the server version differs. |
| Snapshot paths | Grab and Razer often passed `filePath` to work around the capture bridge's output limits. Source records contain historical Windows paths and examples contain placeholder paths. | The Harness wrapper can read snapshots inline. Interpret a recorded snapshot path as a request for evidence. Return inline evidence, or allocate a permitted temporary file at runtime and read it back. A file-save acknowledgment alone does not supply the UIDs the model needs. |
| Snapshot result shape | Some examples use a scoped `browser_observation` object containing headings, UIDs, options, values, and validation. Raw Chrome MCP can return text or a file acknowledgment. | Harness compacts inline snapshot results to 6,000 characters and renders the result as text. Return evidence in the format the model expects, preserve the controls needed for the next decision, and keep the raw result separately for audit. Test UIDs, required states, options, and validation under compaction. |
| Browser state and identity | Recorded UIDs, page IDs, and frame boundaries come from one browser connection. Apply can open a modal or a new tab, or change the URL in place. | Bind UIDs to the current page, frame, and snapshot. Recheck the current job and take a fresh snapshot after navigation or reconnect. During replay, generate fresh fixture IDs or remap them consistently with the observed tool results. |
| Click and fill behavior | Codex verified fresh snapshots after actions and recorded partial fills and validation failures. | Harness can take implicit snapshots around clicks and fills, recover dropdown selections, and emit `Opened. Options`, `FAILED`, or `STOP`. Decide which layer owns recovery. Report any partial change before retrying and verify the committed result. |
| Posting screenshots | The queue workflow captures the main posting with Apply visible before entering the form and stores it under `sql_db/pics/`. | `take_screenshot` is absent from the default allowlist. Add support for the posting screenshot or a compatible wrapper. Decide whether to return an attachment, a file reference, or both. Verify the selected model route accepts images if they are sent inline. Keep form-step screenshots out of the posting directory. |
| DOM-only controls | Some captures use `evaluate_script` for visible listbox options that have no AX UID or for DOM labels associated with hidden radio and checkbox inputs. | `evaluate_script` is absent from the default allowlist. Provide scoped actions for selecting an exact visible option and activating a label for a verified UID. If compatibility requires enabling script evaluation, limit it to the application page and validate the resulting selection with a fresh observation. |
| Connection and permissions | Codex attached to a running Chrome instance, waited for permission where required, and sometimes reconnected. The capture bridge used paths writable by the local MCP server. | The local web profile uses stable Chrome with `autoConnect`. Preserve connection ownership and permission prompts, and refresh browser state after reconnecting. Resolve temporary files and workspace artifacts against the current host's allowed roots. |

Harness references: [web profile](.dsh/profiles/web/cordis.patch.yml), [Chrome provider](packages/experimental/browser-use-chrome-devtools-mcp/src/index.ts), [version pin](packages/experimental/browser-use-chrome-devtools-mcp/package.json), [browser runtime](packages/experimental/browser-use-runtime/src/mcp.ts), and [MCP client](packages/mcp/mcp-client/src/tools.ts).

## Workflow differences

| Area | What the application profile needs |
| --- | --- |
| Queue, filenames, and CV | Codex used a separate SQLite queue and Python helpers. Check pending rows before opening Chrome and identify each job by its exact queued URL. Fill an empty position after verifying the posting. Use the existing episode allocation and screenshot naming rules. Resolve the CV from the candidate profile and give `upload_file` a permitted local path in `filePaths`. Never use a historical username or temp filename as a required workspace path. |
| Candidate information | Use `info.yaml`, answers given for the current application, and the credential entry for the verified employer tenant. Ask for missing required facts. Use permitted mailbox access for verification and redact passwords, OTPs, activation URLs, private contact values, and unrelated mail from training exports. |
| Handoffs and consent | Codex asked asynchronous questions and appended resumed work to the same episode. Give the profile a way to pause for the required answer and resume from fresh browser evidence. Apply the user's standing directions for mandatory application consent and optional opt-ins. |
| Final review and submission | Current Harness guidance stops at review and prohibits final submission. The Grab example continues after explicit approval for a specific posting. To support that cycle, use a job-specific approval check in the application profile, confirm the approved review is current, and Submit once. Verify employer or portal confirmation before changing the exact row to applied. Record a user-directed flag override as a distinct event. |
| Closing tabs | Harness guidance limits actions to tabs the agent opened. The application workflow now requires verified closure of every related tab after completion. Retain tab ownership and job provenance. Before closing an authorized related tab, verify job provenance from the current page or the episode history, including posting tabs that redirected to a careers landing page and related policy or verification tabs. Verify closure and preservation of unrelated tabs. |
| Training rows | Episode JSONL interleaves trace records and curated examples. Select `kind == "example"` for training and preserve the distinction between `sequence` and `decision`. Keep trace and examples in the same train or eval split. Treat failed calls, handoffs, and manual tracker overrides as their recorded event types. |
| Conversation serialization | The dataset pairs each assistant tool call with its tool result, sometimes augmenting results with a curated observation. Match `messages`, `tools`, call IDs, `tool_call_id`, argument serialization, and the deployed model's renderer. Check that the model receives each observation before the decision it supports. |

Dataset references: [train workflow](../dev-stuff/auto-job-applier/train/README.md), [queue workflow](../dev-stuff/auto-job-applier/sql_db/AGENTS.md), [Grab](../dev-stuff/auto-job-applier/train/grab_linkedin_software-engineer.jsonl), [Razer](../dev-stuff/auto-job-applier/train/razor_workday_ai-engineer-intern.jsonl), and [Enzo](../dev-stuff/auto-job-applier/train/easyapply_enzo.jsonl). The [LinkedIn guide](../dev-stuff/auto-job-applier/control/linkedineasyapply.txt) and [Workday guide](../dev-stuff/auto-job-applier/control/workdaycontrol.txt) cover the portal-specific steps.

## Working context for a 35B model with a 44k window

The runtime controls what the model sees on each call. Keep the ordered JSONL on disk for audit and replay. Build each prompt from the current posting, applicable instructions, a compact checkpoint, the latest relevant snapshot, and the recent tool calls and results needed for the next decision.

### Required harness changes

- **Reset model context per application.** Start a fresh working context when moving to a different queued application. Load the new posting, applicable candidate preferences, browser tools, and standing workflow rules. Keep prior DOM snapshots, UIDs, tool outputs, and submission approvals scoped to their own episode. Resume an interrupted application from that application's checkpoint and a fresh snapshot. The authorized Chrome session can stay signed in across applications.
- **Use compact Chrome MCP snapshots by default.** Use the existing Chrome MCP snapshot compactor with inline results scoped to the active form or dialog. Keep the controls and evidence needed for the next action. Request a broader snapshot when missing controls, incomplete choices, or a validation failure requires it. Store full capture evidence in the episode when needed and return to compact observations after resolving the issue.

### Runtime projection

1. Write a checkpoint when a section is confirmed saved or the run pauses. Include the exact job identity, current section, verified saved sections, outstanding fields, unresolved validation, user answers and their scope, and submission approval status. Separate field edits from values confirmed saved.
2. Drop completed sections' DOM snapshots from the next prompt. Scope the current snapshot to the active form or dialog and keep relevant UIDs, labels, required states, values, choices, validation, and navigation. Keep a prior observation only while it is needed to verify the current action.
3. Refresh the snapshot after navigation, reconnects, or UIDs changing. Keep snapshot UIDs out of durable checkpoints. If the current context lacks the evidence needed to act, take a fresh snapshot.
4. Start with a routine input target of **12–16k tokens** for a 44k window and reserve space for generation and unexpected tool output. Count the rendered prompt with the deployed model's tokenizer, including tool definitions and chat-template tokens. Tune the target against measured application runs.
5. Reuse the existing Chrome snapshot compactor and old-snapshot pruner. Add checkpointing at verified step boundaries so completed observations can expire before the general compaction threshold. Keep approval, unresolved answers, and current verification evidence available under compaction.

For example, after Grab's work experience was verified saved, the Education prompt could carry `work_experience: verified_saved` and a fresh Education snapshot. The work experience editors, dates, and old UIDs could remain in the source trace.

[Chrome snapshot compaction](packages/experimental/browser-use-runtime/src/mcp.ts) · [Old snapshot pruning](packages/compaction/compaction-tool-result-pruner/src/index.ts)

### Training projection

Keep the existing episode JSONL. At training time, derive compact examples with the same projection used by the deployed runtime. Render tool definitions, messages, and paired tool results with the deployed model's chat template. Each example should expose only observations available before its target action. Include examples that begin midway through an application, resume after a user answer, recover from validation, and request a fresh snapshot when the current evidence is insufficient. Keep sensitive applicant data out of the training export.

## Compatibility checks before deployment

1. Compare the deployed tool definitions and rendered tool results against representative Grab, Razer, and Enzo examples.
2. Replay navigation, dropdown and radio selection, and validation recovery on a fixture or approved draft. Confirm the slots for tool calls and results stay paired and UIDs remain current.
3. Run with a different username or workspace path. Verify the model receives snapshot evidence, the posting PNG is saved, and résumé upload uses the configured path.
4. Test missing-answer handoff, reconnect, and resume. Confirm the same episode continues with fresh page and element IDs.
5. In a fixture, verify that submission without approval is blocked, an uncertain outcome leaves the tracker pending, a confirmed outcome sets the correct row to applied, and tab cleanup preserves unrelated tabs.
6. Replay a long application and measure rendered input tokens after each action. Confirm that saved-section snapshots disappear from the working context while unresolved fields, approval state, current UIDs, and the ability to resume are preserved.
7. Start a second application and verify that it receives a fresh model context. Confirm that compact Chrome MCP results are the default and a broader snapshot is requested only when needed.
