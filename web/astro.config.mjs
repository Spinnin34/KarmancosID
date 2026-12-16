// @ts-check
import { defineConfig } from 'astro/config';
import { fileURLToPath } from 'node:url';

import node from '@astrojs/node';
import vue from '@astrojs/vue';

import tailwindcss from '@tailwindcss/vite';

const srcDir = fileURLToPath(new URL('./src', import.meta.url));

// https://astro.build/config
export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  integrations: [vue()],
  devToolbar: { enabled: false },
  security: {
    // Astro would reject the token request that browser apps must send from their own origin.
    // Every endpoint that uses the session cookie checks origin and CSRF token in `requireCsrf`.
    checkOrigin: false
  },

  vite: {
    plugins: [tailwindcss()],
    resolve: { alias: { '@': srcDir } }
  }
});
