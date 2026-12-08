import { defineConfig } from 'astro/config';

export default defineConfig({
  output: 'static',
  markdown: {
    shikiConfig: {
      langs: [{ name: 'dockerignore', scopeName: 'source.dockerignore', patterns: [
        { match: '^#.*$', name: 'comment.line.number-sign' },
      ] }],
      themes: {
        light: 'github-light',
        dark: 'github-dark',
      },
      wrap: false,
    },
  },
});
