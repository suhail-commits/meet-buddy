import { defineConfig } from 'wxt';
import tailwindcss from '@tailwindcss/vite';

// See https://wxt.dev/api/reference/wxt/interfaces/inlineconfig.html
export default defineConfig({
  modules: ['@wxt-dev/module-react'],
  vite: () => ({
    plugins: [tailwindcss()],
  }),
  manifest: {
    name: 'Meet Buddy',
    description: 'Private live helper for your meetings',
    // Gives the extension a toolbar icon. Clicking it opens the side panel.
    action: { default_title: 'Open Meet Buddy' },
    permissions: [
      'sidePanel', // the panel on the right
      'storage', // save settings and API keys on this laptop
      'tabCapture', // hear the meeting tab
      'offscreen', // hidden page that does the audio work
    ],
    // Websites the extension is allowed to talk to.
    host_permissions: [
      'https://token.assemblyai.com/*',
      'https://streaming.assemblyai.com/*',
      'http://127.0.0.1:7823/*', // the local helper that connects to Claude Code
    ],
  },
});
