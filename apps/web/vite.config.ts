import { defineConfig } from 'vite';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  plugins:[tanstackStart({spa:{enabled:true}}),react()],
  server:{host:'127.0.0.1',port:8741,strictPort:true,proxy:{'/api':{target:'http://127.0.0.1:8742'},'/mcp':{target:'http://127.0.0.1:8742'}}},
  build:{outDir:'dist'},
});
