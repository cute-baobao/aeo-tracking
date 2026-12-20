import { defineConfig } from 'tsup';
export default defineConfig({entry:['src/index.ts'],format:['esm'],outDir:'dist',clean:true,noExternal:[/^(?:@aeo\/|@hono\/|hono(?:\/|$)|drizzle-orm(?:\/|$)|openai(?:\/|$)|zod(?:\/|$))/],removeNodeProtocol:false,target:'node24'});
