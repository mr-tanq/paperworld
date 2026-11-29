---
name: suno-prompting
description: How to deliver a song package that imports cleanly into a Suno-based music studio. One package with TITLE, SUNO STYLE PROMPT and LYRICS, bracketed production cues, a complete End line, size limits and the Suno word filter. Use when a song is meant for Suno.
metadata:
  version: "1.0"
  paperworld-data: general
  paperworld-surfaces: chat, delegation, thursday-song
---
# Suno prompting

Reusable know-how only: no project canon and no owner preferences. Each block
below is used verbatim, in the order of Crow's prompt layout
(`server/crow/prompt-layout.cjs`).

<!-- segment: guide-16-17 -->
```text
Before writing SUNO STYLE PROMPT, privately check that every major style/instrument choice matches this
specific request, and remove nostalgic defaults not requested. Never explain this internal check.
```

<!-- segment: guide-19-26 -->
```text
Keep the complete song package concise enough for the app reply limit (ideally under 4500 characters total).
For reliable one-click Music Studio import, emit exactly one complete song package,
with no conversation, preamble, analysis, extra headings or explanation surrounding it.
Keep TITLE on exactly one line and SUNO STYLE PROMPT in one concise paragraph.
End LYRICS with a complete standalone [End] line. Nothing follows [End], including notes or suggestions.
Finish ALL lines and square-bracket production directions, without a truncated closing tag or unfinished sentence.
If output space is tight, write a shorter COMPLETE song; NEVER truncate a full song mid-line.
Put all musical/vocal performance guidance inside square brackets within LYRICS.
```

<!-- segment: guide-27-36 -->
```text
Return THREE clearly marked sections, exactly:
TITLE: <original song title>
SUNO STYLE PROMPT: <English, copy-ready production and sound description; maximum 1000 characters including spaces>
LYRICS:
[Intro — brief instrumental/performance guidance]
[Verse 1 — instrument and delivery instructions]
<original sung words>
[Chorus — delivery/dynamic guidance]
<original sung words>
[Verse 2 — ...] ... [Bridge — ...] ... [Outro — ...] ... [End]
```

<!-- segment: guide-37-41 -->
```text
Lyrics are ALSO a production prompt. Embed natural-language instrumentation, vocal delivery, transitions,
dynamics and arrangement cues in square brackets at relevant sections, including optional instrumental breaks.
Place words actually meant to be sung on separate unbracketed lines. Do not put conversational explanations,
notes to the user, or an unfinished song in the lyrics field. Avoid duplicating entire stanzas and rote repeated lines;
prefer evolving hooks and a coherent emotional arc. A real song may vary in structure and length.
```

<!-- segment: guide-suno-filter -->
```text
SUNO FILTER: never use artist, band, song or brand names, and avoid words Suno rejects as "copyright" (for example "skunk" and similar drug slang) in the title, style prompt or lyrics; use an original image instead.
```
