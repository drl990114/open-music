---
name: edit-score
description: Discuss, revise, and compare an existing score in OpenMusic Desktop. Use for scoped edits to selected tracks or measures, follow-up revisions with added or removed score context, candidate audition and adoption, or restoring a saved score version. 对应曲谱讨论、选段改谱、增删上下文、二次编辑和版本恢复。
---

# Revise a score in OpenMusic

Use the OpenMusic desktop workspace with the intended project open. Installing this skill adds agent instructions. Score editing and model calls run in the app with the user's configured model. If the desktop UI is unavailable, prepare the exact track, measure range and request for the user to submit. Report the preparation as a handoff.

## Choose the scope and mode

1. Confirm the current score. If a candidate or historical version is visible, choose **回到当前曲谱 / Return to current score** before sending a score-bound request. Ask which track or version the user means only when it cannot be determined from their instructions and the workspace.
2. In the assistant, choose **技能 → 选段改谱 / Skills → Revise a passage**. Use **添加片段 / Add passage** to pick a track and the first and last measure. You can also drag across measures on the score and use **添加到对话 / Add to conversation**, or **添加并改谱 / Add for editing** from Compose mode. Attach additional ranges one at a time. The draft supports up to eight passages, up to 1,024 measures each. Clicking a chip locates its source. Use the chip's remove control to change draft scope. Clearing the highlight in the score leaves the draft attachments in place.
3. Use **讨论音乐 / Discuss music** for a read-only question. Before sending an edit, verify the attached passages. For a global change such as tempo or title, explicitly select **修改整份曲谱 / Edit whole score**. If an edit depends on material across a measure boundary, include both linked measures within the intended scope.

Write in musical terms, with an audible target and an explicit invariant. Examples:

- **Discuss** — “Explain why the bass in the attached bars feels ahead of the beat. Point to two rhythms in the score and suggest a practice approach.”
- **Edit** — “In the attached guitar bars, keep the pitches and rhythm. Soften the offbeats and keep the first beat prominent. Preserve the other tracks.”
- **Edit** — “In the attached drum bars, simplify the fill so it leads into the return. Keep the same total length and leave the bass groove intact.”

## Listen, revise again, or restore

- Open the intended candidate and choose a track and measure range under **修改片段 / Changed passages** to hear it on a loop. Use **原版 / Original** and **候选 / Candidate** to compare the same passage. Original means the candidate's base. Report the candidate as current only after **采用 / Apply** succeeds and the current score updates. Adopting a candidate based on an older version replaces the entire current score. For a local change the user wants to keep, rerun it against the current score so recent edits are preserved.
- For a follow-up on the adopted score, use **沿用片段 / Reuse passages** from the earlier user message to add the same passages to the new draft. Use **编辑这条要求 / Edit request** to bring the earlier text and scope back together. The earlier draft can be recovered with **撤销替换 / Undo replacement** while that action is available. Either way, inspect the chip list again before sending.
- Resolve each stale attachment on the current score or remove it and reselect the intended range. Matching bar numbers can refer to different passages after revision. After removal, confirm that a local edit still has the required chips.
- To go back to a previously accepted version, open **历史 / History**, preview the intended entry, and use **恢复此版本 / Restore this revision**. Restoration creates a new current revision while retaining history. If a task fails or is stopped, check the run status and current score before retrying.

Report which track and measures were discussed or changed, whether the result is a candidate or the current revision, and whether playback and transitions were actually reviewed.
