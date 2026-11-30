---
name: export-score
description: Audition, loop, mix, or export a saved score from OpenMusic Desktop. Use for local instrument playback, isolated track checks, selecting an export format, or saving and verifying JSON, Guitar Pro, MIDI, or instrumental WAV files. 对应循环试听、分轨混音、曲谱和器乐音频导出。
---

# Listen and export in OpenMusic

Use the OpenMusic desktop workspace. Playback and export of a saved score use local resources without a model API. Installing this skill adds instructions. If the app is unavailable, give the user the format and steps and report the file as pending.

## Listen before exporting

- In the score, check the active version and start playback. Drag across the desired measures and choose **循环试听 / Loop selection** to hear a passage repeatedly. If a repeat or jump makes the selected bars nonconsecutive in playback order, choose a smaller continuous phrase or set A/B at the actual playback positions under **练习设置 / Practice settings**. Use **清除循环 / Clear loop** to resume normal playback.
- In **音轨与混音 / Tracks and mixer**, use solo, mute and volume to check a part or prepare the desired WAV mix. The displayed-tracks checkboxes only change notation. Clear temporary solo/mute settings before exporting a full ensemble. Practice tempo, count-in and loop are listening controls. For a recording with a different score tempo or a shorter arrangement, make and verify the corresponding score version first.

## Choose the deliverable

| Format | Use it for |
| --- | --- |
| JSON | Reopening an editable OpenMusic score. For a full project backup with conversations and history, close OpenMusic and back up the project directory and application index. |
| Guitar Pro (`.gp`) | Continuing notation or guitar tab editing in Guitar Pro. Reopen it if imported techniques or metadata matter. |
| MIDI (`.mid`) | Continuing arrangement in a DAW. Assign sounds in the DAW and check tempo, track layout and pitch bends on import. |
| WAV (`.wav`) | Sharing the full instrumental render, using the current score and playback soundfonts and mix. The standard render is 44.1 kHz, 16-bit stereo PCM. |

For a YuE2-generated song, open **生成歌曲 / Generate song** and select the intended version. Save its FLAC or original ABC directly. For editable notation or multitrack MIDI, choose **创建可编辑曲谱 / Create editable score**, preview the two melodies, apply the candidate and export the current revision. **试听原唱 / Listen to original** plays the matching recording.

## Save and verify

1. Use **技能 → 导出当前曲谱 / Skills → Export the current score** in the assistant, or open **导出 / Export** in the toolbar. Check **导出版本 / Exporting revision**. New exports use the current saved score even when another version is being previewed. An intended candidate must be adopted before making a new export from it. For a historical revision, check **已有导出 / Previous exports** first. Restore the revision if a new export is needed and the user intends to change the current version.
2. Pick the format and destination in the native save dialog. If external saving is cancelled or fails after generation, use the retained entry in **已有导出 / Previous exports** to retry saving. Check the version and format on that row before choosing it.
3. Confirm the external path and actual result. Report a project-only export separately when the file is still inside the project. Report conversion or rendering warnings when present. If the user cares about conversion fidelity, reopen the GP/MIDI in a compatible editor. For WAV check that it plays and that the intended parts are audible, including tails or fades where requested. Treat export completion and listening review as separate results.

Example request: “Export the current full arrangement as stereo WAV and an editable MIDI. Clear the temporary bass solo for the WAV, then confirm both files landed in my chosen folder.”
