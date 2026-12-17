import { existsSync } from 'node:fs';
import { defineConfig } from '@playwright/test';
// The screen tests run in a real Chromium against the Vite dev server. Chrome on Windows (Naveen's PC and the Verify
// check), the pre-installed Chromium in a cloud container, or PW_CHROME to point at another one.
const chrome = process.env.PW_CHROME
  || (process.platform === 'win32' ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
    : ['/opt/pw-browsers/chromium', '/usr/bin/chromium', '/usr/bin/google-chrome'].find((file) => existsSync(file)));
// WebGL (3D Studio) needs a software GPU on machines without one, such as the Windows runner: SwiftShader through ANGLE.
// Drawing 3D in software on a CI runner is slower than on a PC, so CI gets 90 s a test.
export default defineConfig({ testDir: './ui', timeout: process.env.CI ? 90000 : 30000, use: { baseURL:'http://127.0.0.1:5178', browserName:'chromium', launchOptions:{executablePath:chrome,args:['--disable-gpu','--use-angle=swiftshader','--enable-unsafe-swiftshader',...(process.platform === 'win32' ? [] : ['--no-sandbox'])]} }, webServer:{command:'npm run dev -- --host 127.0.0.1 --port 5178 --strictPort',url:'http://127.0.0.1:5178/tests/ui-fixtures/',timeout:60000,reuseExistingServer:false}, reporter:'list' });
