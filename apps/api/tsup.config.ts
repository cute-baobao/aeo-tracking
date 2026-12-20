import { defineConfig } from 'tsup';
export default defineConfig({
  entry:['src/index.ts'],format:['esm'],outDir:'dist',clean:true,
  noExternal:[/.*/],removeNodeProtocol:false,target:'node24',
  banner:{js:"import { createRequire } from 'node:module'; const require = createRequire(import.meta.url);"},
});
