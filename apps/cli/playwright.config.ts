import { createBrowserTestConfig } from '@davidvornholt/browser-testing/playwright-config';

export default createBrowserTestConfig({
  baseUrl: 'http://127.0.0.1:3190',
  webServerCommand: 'bun browser/serve.ts 3190',
});
