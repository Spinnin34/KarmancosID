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

  vite: {
    plugins: [tailwindcss()],
    resolve: { alias: { '@': srcDir } }
  }
});
