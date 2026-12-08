# Nostalgiq

A browser app for writing down, recording and retelling personal memories — with you approving every sentence.

## Run it

No build step or dependencies. Serve the folder and open it:

```bash
cd ~/Documents/NostalgiqApp && python3 -m http.server 5173
```

Then visit http://localhost:5173. (Opening `index.html` directly also works in Chrome, but a local server is more reliable for microphone access.)

## How it works

1. **Write & record** — a memory starts as answer **A1**. Add optional audio recordings to any answer.
2. **Prepare with AI** — Nostalgiq builds a prompt with your written answers, each labelled with its ID. Copy it into any AI assistant. Nothing is sent automatically.
3. **Import** — paste the AI's JSON reply. Follow-up questions go to *Your words*; answering one creates A2, A3, and so on.
4. **Review** — each proposed sentence is shown beside the answer it cites, with the quoted excerpt highlighted. Sentences are flagged (⚑) when they cite an unknown answer, give no source, quote words that aren't in the answer, or quote too little to check. Keep, edit, reject, reorder, or add your own sentences.
5. **Approve** — once every sentence is decided, tick the confirmation and approve. Each approval is saved as a version.
6. **Versions** — see what changed from the previous version (sentence counts plus a word-level diff), which sentences were approved with warnings, and which cited answers have been edited since.
7. **Photos** — add a few pictures when you write the memory or later from *Your words*. Large photos are scaled down to save space; captions are searchable.
8. **Memory book** — your approved story (or your own words from A1, until you approve one) laid out as pages over an illustrated scene, with your photos and ambient sounds. Nostalgiq suggests the place, time of day, weather and sounds from words you actually wrote (★, with the quote shown); you can change any of them or use one of your photos as the background. The sounds are synthesized in the browser as stand-ins for what you described, not recordings of the real day. Your own recordings play on the last page.

Search on the Memories page covers titles, places, tags, answers, questions, photo captions and approved stories. **Backup** downloads everything, including recordings and photos, as one JSON file and can restore it.

## Storage & scope

Text, audio and photos are stored in this browser's IndexedDB. Clearing site data deletes them, so keep backups.

Nostalgiq helps people revisit and tell their memories. It doesn't verify that a memory is historically accurate, and it doesn't measure whether revisiting it improves well-being. The source check only confirms that a sentence's quoted excerpt appears in what you wrote.

## Files

- `index.html` — shell and footer disclaimer
- `css/styles.css` — white + infrared theme
- `js/db.js` — IndexedDB storage (memories, audio, photos)
- `js/atmosphere.js` — reads scenery and sounds from your words; draws the illustrated scenes
- `js/soundscape.js` — ambient sounds synthesized with the Web Audio API (no audio files)
- `js/core.js` — prompt builder, reply parser, excerpt matching, diffs (no DOM)
- `js/app.js` — UI and routing
