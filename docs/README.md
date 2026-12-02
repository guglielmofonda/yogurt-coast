# Using Yogurt + Coast

Start with the [Mac build instructions](building.md#run-on-your-mac). Yogurt + Coast runs without a publisher account or a meeting bot.

## Record calls automatically

Turn on **Settings → General → Automatically record calls** to let Yogurt start recording in the background while it is running. This setting is off on new installs. Yogurt looks for a supported call app using the microphone. In a browser, the active tab must also identify a call. A calendar event supplies the meeting title when available.

An automatically started recording stops and saves after seven continuous minutes without speech on either side. Speaking or listening to someone speak resets the timer. A pause or a gap in the audio starts the count over. You can stop earlier from the recording controls. Turn on **Stop recording when the call ends** to save after a detected hang-up, including calls Yogurt started automatically. On Mac, Yogurt can recognize the Leave call control in Google Meet with Accessibility permission. Existing browser Automation access also lets it check whether a previously observed meeting tab closed. A tab switch alone keeps the recording going.

## Attach screenshots after a call

1. Open **Settings → Coast Local** in Yogurt. Download Coast Local, move it to **Applications**, and open it. Allow screen recording when macOS asks. [Get Coast Local](https://coast.app/)
2. In Coast’s settings, enable **Command Line Interface**. Keep Coast running during meetings. Return to Yogurt and choose **Check now**. **Connected** means Yogurt can reach Coast on this Mac. Finish Yogurt’s local model setup before recording.
3. Choose **Start recording**. Take notes as usual. When recording stops, Yogurt asks Coast for frames from the recorded intervals and skips pauses. Yogurt looks for a sharing indicator in the focused call window, a browser banner identifying the shared tab, or a call toolbar explicitly naming the focused window. In Zoom, the named presenter tab beside **Meeting** also identifies a share. Yogurt checks the visible document or chart and crops the readable area around overlapping chat or video panels. A local model selects distinct slides and demo steps using their text and the meeting context.
4. Open the finished meeting’s **Screenshots** tab. Scroll through the thumbnails in capture order. Click any screenshot to open it at full size. Press **Esc** to return to the same place in the grid.

Coast controls when it captures your screen. The recording window controls which frames Yogurt imports. If the gallery says **Screenshot selection is incomplete**, check that Coast is running and its local bridge is available, then click **Try again**. **No shared content was selected for this meeting** means processing finished with an empty selection. A hidden sharing toolbar or an unsupported call app can leave a genuine presentation unverified. Calendar and inbox windows, participant grids, and separate work documents are skipped by default.

Open **Screenshots → Review earlier screenshots** to recover useful presentations that an older version missed. Previously excluded images stay hidden while Yogurt checks them. This updates screenshot search, Ask, and summary image links. **Restore earlier selection** brings back the original attachments on this Mac. If Coast no longer has a frame, the existing attachment is kept for review.

## File recurring meetings

Open **Automations → New rule**. Pick a **Calendar series** to follow its occurrences even when one has a different title. Choose **Exact meeting title** for imported notes or recurring calls without a calendar series. Select **Add to folder** or **Add tag** and save. Rules run locally on existing and future matching notes. Pausing a rule stops new matches, and turning it on again includes matches it missed. Removing a rule preserves past assignments. Tags appear beneath the meeting title and can be found in Search.

Finished meetings open on **Summary**. If a summary is missing, you can generate one when the note has a transcript or written notes. Recording and prepared meetings open on **My notes**.

## Find what was on screen

Apple Vision extracts text from each attached image. In **Summary**, hover over an **Image** link or focus it with **Tab** to preview the matching screenshot beside the text. Move away or press **Esc** to dismiss the preview. Click the link or press **Enter** to open the full-size image. These links use the screenshot text already on your device and also appear in existing summaries. Press **⌘K** and enter a phrase from a slide or demo. A result labeled **Screenshot** shows the matching text and opens that image in **Screenshots**. In **Ask**, choose **Open screenshot** on a screenshot citation to see its source.

![Searching for Tidal Atlas finds the Fieldwork cover review. Its Screenshot result quotes the cover title.](assets/coast-search.webp)

In this fictional design review, the shared cover proof is the only place the words “Tidal Atlas” appear. Saved images and their text live in Yogurt’s profile on your Mac, by default `~/Library/Application Support/Yogurt`.

## Bring your Granola notes into Yogurt

1. In Granola, open **Settings → Profile → Generate CSV** and select your workspaces. Download the export from Granola’s email. Granola includes notes you own that have a summary. [Granola’s export guide](https://docs.granola.ai/help-center/sharing/exporting-notes)
2. On Yogurt’s **Meetings** home screen, choose **Import from Granola**. Select the downloaded ZIP or an extracted CSV. Yogurt reads it locally, shows how many meetings are new, and lists skipped rows before you confirm.
3. Choose **Import notes**. Each meeting keeps its original creation date, personal notes, summary, and available transcript. Each workspace becomes a folder. Search and Ask can use the imported text. Importing the same meeting again preserves your edits in Yogurt.

The importer accepts up to 128 MB of uncompressed CSV data per import. You can select workspace CSVs individually for a larger export. Granola’s export contains text. Audio and Coast screen captures are available for meetings recorded with those features in Yogurt.

## Choose calendars

Open **Agenda → Calendars**, grant macOS calendar access, and check the calendars you want Yogurt to use. New installations start with an empty selection. Newly discovered calendars also start unchecked. Checked calendars appear first. Your selection applies to the agenda, reminders, meeting matching, and calendar queries from agents.

For Google, iCloud, or another account, add the account in Apple’s **Calendar → Add Account**, then return to the picker. macOS handles sign-in and provider sync. To narrow your agenda further, turn on **Hide events without a call link**. [Apple’s calendar account guide](https://support.apple.com/guide/calendar/add-calendars-and-calendar-accounts-icl4308d6701/mac)

## Connect an agent

Keep Yogurt + Coast open. In **Settings → AI apps**, turn on **Let AI apps read your meetings**. Leave **Let AI apps make changes** off for a query-only setup. Read access covers notes, transcripts, saved recordings, and screenshot text. The commands below also start the MCP helper with `--read-only`.

### Codex on the same Mac

For a packaged build in Applications, run:

```sh
codex mcp add yogurt-coast -- "/Applications/Yogurt + Coast.app/Contents/Resources/bin/yogurt-mcp" --read-only
```

If you use `pnpm dev`, run this instead from the root of the checkout:

```sh
codex mcp add yogurt-coast -- "$PWD/app/resources/bin/yogurt-mcp" --read-only
```

Open a new Codex chat. Ask it to search Yogurt for a term on a slide and quote the matching screen text with its capture time. The server provides `search`, `get_screenshot_text`, and `ask`, alongside meeting and calendar tools.

### Hermes on another computer

Use an existing SSH connection to the Mac holding your meetings. In this example its SSH alias is `meeting-mac`. With the packaged app open there, run the following on the Hermes computer:

```sh
hermes mcp add yogurt-coast --command /usr/bin/ssh --args -T meeting-mac '"/Applications/Yogurt + Coast.app/Contents/Resources/bin/yogurt-mcp" --read-only'
hermes mcp test yogurt-coast
```

For a source build, substitute the absolute helper path on the meeting Mac. Start a new Hermes session or use `/reload-mcp`. Keep the meeting Mac awake and reachable. SSH carries the query and its results between the two computers. A hosted model configured in either agent can receive the meeting content the agent retrieves.

## Report a problem

Include your macOS version, the fork commit you built, and what happened. Use fictional notes or screenshots if you need to show an example. [Open an issue in Yogurt + Coast](https://github.com/guglielmofonda/yogurt-coast/issues)
