import { spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { expect, test } from 'playwright/test';
import { copyExtensions } from '../../scripts/extensions.mjs';
import { startStaticServer } from '../static-server.mjs';

const directory = resolve('.test-output/formats');
const formats = {
  'live-html': { engine: 'r', options: '' },
  'live-revealjs': { engine: 'r', options: 'execute:\n  echo: true\n' },
  'live-dashboard': { engine: 'webr', options: 'engine: markdown\n' }
};
let server: { origin: string; close: () => Promise<void> };

function source(format: string, { engine, options }: { engine: string; options: string }) {
  return `---
format: ${format}
${options}filters:
  - plotcat
webr:
  packages:
    - svglite
---

## Exercise

::: {.plotcat id="cars"}
\`\`\`{${engine}}
#| eval: false
plot(cars)
\`\`\`

\`\`\`{${engine}}
#| eval: false
plot(1)
\`\`\`
:::
`;
}

test.beforeAll(async () => {
  mkdirSync(directory, { recursive: true });
  copyExtensions(directory);
  for (const [format, settings] of Object.entries(formats)) {
    writeFileSync(resolve(directory, `${format}.qmd`), source(format, settings));
    const windows = process.platform === 'win32';
    const result = spawnSync(windows ? 'quarto.cmd' : 'quarto', ['render', `${format}.qmd`], { cwd: directory, encoding: 'utf8', shell: windows });
    expect(result.status, result.stdout + result.stderr).toBe(0);
  }
  server = await startStaticServer(directory);
});

test.afterAll(async () => {
  await server?.close();
});

for (const format of Object.keys(formats)) {
  test(`an exercise renders, runs and scores in ${format}`, async ({ page }) => {
    await page.goto(`${server.origin}/${format}.html${format === 'live-revealjs' ? '#/exercise' : ''}`);
    const widget = page.locator('#plotcat-cars');
    await expect(widget.locator('.plotcat__target svg')).toHaveCount(1, { timeout: 480_000 });
    const content = widget.locator('.cm-content');
    await content.click();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
    await page.keyboard.press('Backspace');
    await content.fill('plot(cars)');
    await widget.locator('[data-plotcat-run]').click();
    await expect(widget.locator('.plotcat__score')).toHaveText('100%');
  });
}
