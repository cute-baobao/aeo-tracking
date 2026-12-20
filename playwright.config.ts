import { defineConfig } from '@playwright/test';
export default defineConfig({
  testDir:'./tests/browser',workers:1,timeout:30000,
  use:{baseURL:'http://127.0.0.1:8741',channel:'chrome',headless:true},
  webServer:{command:'node --import tsx tests/browser-server.ts',url:'http://127.0.0.1:8741/api/v1/health',reuseExistingServer:false,timeout:30000}
});
