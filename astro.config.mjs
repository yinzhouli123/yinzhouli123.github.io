import { defineConfig } from 'astro/config';

export default defineConfig({
  site: 'https://yinzhouli123.github.io',
  base: '/robotics-notes',
  output: 'static',
  markdown: {
    shikiConfig: {
      themes: {
        light: 'github-light',
        dark: 'github-dark',
      },
      wrap: false,
    },
  },
});
