import { defineConfig } from 'vite';
// One page ships (index.html). The *-test.html pages are for development and are served by `npm run dev` as they are.
// base './': every URL in the build is relative, so the same dist/ works at a site's root or under a sub-path
// (GitHub Pages serves a project at https://<user>.github.io/<repo>/).
export default defineConfig({ base: './', build: { target: 'es2022' } });
