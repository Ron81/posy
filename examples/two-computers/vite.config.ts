import { defineConfig } from 'vite';

// The robot and its poses come from the loopback demo. What they import is taken from this
// folder's node_modules, so nothing has to be installed over there; `posy` is the npm package.
export default defineConfig({
  resolve: {
    alias: { posy: 'posy-protocol' },
    dedupe: ['three', '@pixiv/three-vrm', 'posy-protocol'],
  },
  build: { chunkSizeWarningLimit: 1500 },
});
