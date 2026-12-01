<p align="center">
  <img src="app/build/icons/128x128.png" width="76" height="76" alt="" />
</p>

<h1 align="center">Yogurt + Coast</h1>

<p align="center">
  <strong>An open-source, local alternative to Granola, with screen context.</strong><br />
  Your Mac turns calls into notes you can search by what people said and what they showed you.
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#search-a-shared-screen">Search a shared screen</a> ·
  <a href="#everyday-controls">Everyday controls</a> ·
  <a href="docs/README.md#connect-an-agent">Connect an agent</a>
</p>

![The Screenshots tab of the Fieldwork cover review in Yogurt. The second of two images shows the Tidal Atlas cover marked “Approved for print.”](docs/assets/coast-meeting.webp)

In this fictional design review, the note says to send the selected cover to print. Its name, **Tidal Atlas**, appears only on the shared proof. Yogurt keeps that proof with the meeting.

## Search a shared screen

After recording stops, Yogurt checks the focused window for evidence of an active screen share. A local model selects useful slides and demo steps from those windows, and Apple Vision makes their text searchable. Camera-only calls can finish with an empty gallery.

Press **⌘K** and enter words you remember seeing. Searching for **Tidal Atlas** finds the cover review even though the title never appears in the transcript or typed notes.

<p align="center">
  <img src="docs/assets/coast-search.webp" width="700" alt="The search for Tidal Atlas returns Fieldwork cover review with a result labeled Screenshot and the matching words from the cover." />
</p>

## Quick start

The fork ships as source. It requires an Apple silicon Mac with macOS 14.4 or later and at least 8 GB of memory. Install Node.js 24, pnpm 10.7.0, CMake, and Xcode Command Line Tools. [Mac build guide](docs/building.md#run-on-your-mac)

1. **Launch the fork.** Quit any existing copy of Yogurt first. Both builds use the same default meeting library.

   ```sh
   git clone https://github.com/guglielmofonda/yogurt-coast.git
   cd yogurt-coast
   pnpm install --frozen-lockfile
   pnpm -C app native
   pnpm dev
   ```

2. **Record your first call.** Let the local models download, then choose **Start recording**. After you stop, open the meeting to read its summary.
3. **Add screen context (optional).** Open **Settings → Coast Local** for the download, permissions and connection check. With Coast installed, finished recordings have a **Screenshots** tab for shared content. [Setup guide](docs/README.md#attach-screenshots-after-a-call)

## Everyday controls

Home shows the next four days from your selected calendars, followed by your notes in date order. Use the question box to search for a decision across meetings.

![Yogurt Home shows upcoming meetings, recent Fieldwork Editions notes, the Granola import button, and a box for asking about meeting history.](docs/assets/home-granola.webp)

| Task | Where to go |
| --- | --- |
| Bring existing Granola notes with you | On the Meetings home screen, choose **Import from Granola** and select the downloaded ZIP or CSV. Review the counts, then choose **Import notes**. [Migration guide](docs/README.md#bring-your-granola-notes-into-yogurt) |
| File recurring notes | Open **Automations → New rule**. Pick a calendar series or an exact meeting title and choose a folder or tag. |
| Revisit a slide or demo | Open **Screenshots**. Browse by capture time or click an image to enlarge it. |
| Keep up with a person | Open **People → their name → Summary**. After a meeting ends, your selected local Ask model updates each linked person's summary in the background. It uses up to eight recent finished meetings with saved content. It reads written or imported notes first, then uses a saved transcript or screen text when notes are missing. Expand **Source meetings** to read the originals. Older profiles get their first summary when you open them. |
| Find a person | Open **People** in the sidebar and search by name or email. A profile opens upcoming calls and earlier notes. Yogurt uses saved attendees and the calendars you selected (the past 90 days and next two weeks). Older imported notes can match by event title and time or a distinctive recurring title. Those matches are labeled and kept on your device. |
| Prep for a meeting | Open an upcoming meeting on Home. **Meeting prep** shows earlier notes with the same attendees, including imported notes with a matching recurring title. Choose **Prep me for this meeting** for a local brief with sources, follow-ups and questions to ask. |
| Ask about a decision | Open **Ask**. Click the model name beside Send to switch installed models or add a compatible local GGUF chat model. Ask remembers your choice on this device. Auto uses Yogurt’s recommended model. Hover for the exact file and load status. Answers can cite transcripts and screenshots. |
| Choose your calendars | Open **Agenda → Calendars** and check the calendars you want. Google and iCloud accounts already in Apple Calendar work here. |
| Give your agent read access | Enable **Settings → AI apps → Let AI apps read your meetings**. Connect Codex locally or Hermes over SSH with the read-only MCP helper. [Agent setup](docs/README.md#connect-an-agent) |

## What stays on your Mac

Recording, transcription, summaries, screenshot selection, OCR, and Yogurt’s own Q&A run locally. No Yogurt account or meeting bot is required. Coast Local manages its capture history separately. Yogurt copies the selected images into your meeting library.

Setup downloads models, and macOS syncs calendars with the providers you choose. If you connect an agent that uses a hosted model, the meeting content it retrieves can reach that provider. [User guide](docs/README.md) · [Screenshot selection code](app/src/main/coastSelection.ts) · [OCR code](app/native/yogurt-mac/ScreenText.swift)

Yogurt + Coast builds on Frigade’s open-source Yogurt. The example cover uses Lena River Delta imagery from USGS/NASA Landsat. [Upstream Yogurt](https://github.com/FrigadeHQ/yogurt) · [MIT license](LICENSE) · [Third-party notices](THIRD_PARTY_NOTICES.md) · [Image credit](https://science.nasa.gov/earth/earth-observatory/lena-river-delta-2704/)
