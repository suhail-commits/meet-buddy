# Meet Buddy

A private Chrome extension that helps you during meetings. It shows a live transcript, answers questions quietly in a side panel, and (coming soon) writes the meeting notes afterwards.

Works with meetings in Chrome: Google Meet, and Zoom or Teams opened in the browser.

## Run it

```bash
npm install
npm run helper   # terminal 1: local AI helper (keep it open)
npm run dev      # terminal 2: opens Chrome with the extension loaded
```

Then open Meet Buddy's **Settings**: allow the microphone, paste your AssemblyAI key, and check the helper shows as connected.

## Project layout

- `entrypoints/background.ts`: background worker (starts and stops listening)
- `entrypoints/offscreen/`: hidden page that captures audio and streams it to speech-to-text
- `entrypoints/sidepanel/`: the side panel (transcript and "Ask buddy")
- `entrypoints/options/`: settings page
- `helper/`: local helper the extension uses for AI answers
- `lib/`: shared code (messages, settings, speech-to-text, prompts)
