'use strict';

/*
 * Firefox runtime check for the generated extension variant.
 *
 * This is an optional browser check, like the Playwright suites. It is not part
 * of `npm test` or `npm run verify`, and it skips (exit 0) when Firefox,
 * geckodriver or selenium-webdriver is missing.
 *
 * Setup:
 *   npm run package:extension
 *   QB_FIREFOX="C:\Program Files\Mozilla Firefox\firefox.exe"
 *   QB_GECKODRIVER="C:\tools\geckodriver.exe"
 *   npm install --no-save --prefix %TEMP%\qb-ff-test geckodriver selenium-webdriver
 *   node browser-smoke/firefox-runtime.cjs
 *
 * What it proves in real Firefox:
 *   1. the Firefox manifest variant installs as a temporary add-on;
 *   2. the content script mounts the launcher on a matched page;
 *   3. clicking the launcher reaches the background scripts, which open the
 *      dashboard tab at the right URL;
 *   4. the worker answers PING and persists through chrome.storage.local;
 *   5. `core/harvest.js` collects from a real DOM in the content-script world.
 *
 * Firefox loads `moz-extension:` pages in a privileged context, and WebDriver
 * refuses element and script commands there. To still exercise the worker and
 * the harvest core, the check copies the packaged variant to a temp directory
 * and adds a test-only content-script bridge plus `http://127.0.0.1/*` to the
 * match list. The shipped manifest keeps its x.com-only matches and has no
 * bridge.
 */

const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { execFileSync, spawnSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const SOURCE = path.join(ROOT, 'dist', 'firefox-extension');
const FIXTURE = path.join(ROOT, 'tests', 'fixtures', 'harvest-live.html');

const EXT_ID = 'queuebird@eleven-smg.github.io';
const EXT_UUID = '6a1f3d92-4d2c-4b57-9c1e-7c2f4e8a1b03';
const CHANNEL = 'queuebird-probe';
const ENTRIES = ['manifest.json', 'dashboard', 'src', 'vendor'];

function skip(reason) {
  console.log(`SKIP firefox-runtime: ${reason}`);
  process.exit(0);
}

function findFirefox() {
  const candidates = [
    process.env.QB_FIREFOX,
    'C:\\Program Files\\Mozilla Firefox\\firefox.exe',
    'C:\\Program Files (x86)\\Mozilla Firefox\\firefox.exe',
    '/usr/bin/firefox',
    '/usr/local/bin/firefox',
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', [
    'firefox',
  ], { encoding: 'utf8' });
  const found = (which.stdout || '').trim().split(/\r?\n/)[0];
  return found && fs.existsSync(found) ? found : null;
}

function findGeckodriver() {
  const candidates = [
    process.env.QB_GECKODRIVER,
    path.join(os.tmpdir(), 'qb-ff-test', 'bin', 'geckodriver.exe'),
  ].filter(Boolean);
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  const which = spawnSync(process.platform === 'win32' ? 'where' : 'which', [
    'geckodriver',
  ], { encoding: 'utf8' });
  const found = (which.stdout || '').trim().split(/\r?\n/)[0];
  return found && fs.existsSync(found) ? found : null;
}

function loadSelenium() {
  const candidates = [
    'selenium-webdriver',
    path.join(os.tmpdir(), 'qb-ff-test', 'node_modules', 'selenium-webdriver'),
  ];
  for (const candidate of candidates) {
    try {
      return {
        driver: require(candidate),
        firefox: require(`${candidate}/firefox`),
      };
    } catch (_) {
      // Try the next location.
    }
  }
  return null;
}

function copyRecursive(source, target) {
  if (fs.statSync(source).isDirectory()) {
    fs.mkdirSync(target, { recursive: true });
    for (const name of fs.readdirSync(source)) {
      copyRecursive(path.join(source, name), path.join(target, name));
    }
    return;
  }
  fs.copyFileSync(source, target);
}

// Test-only: runs in the extension's content-script world on the fixture page.
// The page talks to it with window.postMessage, and it forwards requests to the
// worker over chrome.runtime.sendMessage or runs the harvest core directly.
const BRIDGE = `'use strict';
(function () {
  function reply(id, payload) {
    window.postMessage(
      { channel: '${CHANNEL}', id: id, payload: payload, reply: true },
      '*'
    );
  }
  window.addEventListener('message', function (event) {
    if (event.source !== window) return;
    var data = event.data;
    if (!data || data.channel !== '${CHANNEL}' || typeof data.id !== 'string') return;

    if (data.action === 'send') {
      try {
        chrome.runtime.sendMessage(data.message || {}, function (response) {
          var error = chrome.runtime.lastError;
          reply(data.id, {
            response: response || null,
            error: error ? String(error.message || error) : null
          });
        });
      } catch (error) {
        reply(data.id, { response: null, error: String(error) });
      }
      return;
    }

    if (data.action === 'harvest') {
      try {
        var core = globalThis.QueuebirdCore;
        var set = core && core.selectors && core.selectors.createSelectorSet();
        if (!core || !core.harvest || !set || !set.ok) {
          reply(data.id, { response: { ok: false, reason: 'core-unavailable' } });
          return;
        }
        var result = core.harvest.collect(document, {
          selectors: set.set.groups.harvest,
          limit: 50
        });
        reply(data.id, {
          response: {
            ok: result.ok === true,
            observations: result.observations,
            stats: result.stats,
            selectorVersion: set.set.version
          }
        });
      } catch (error) {
        reply(data.id, { response: { ok: false, reason: 'threw:' + String(error) } });
      }
      return;
    }

    reply(data.id, { error: 'unknown-action' });
  });
})();
`;

function zipDirectory(dir, entries, target) {
  if (process.platform === 'win32') {
    execFileSync('tar', ['-a', '-c', '-f', target, ...entries], {
      cwd: dir,
      stdio: 'pipe',
    });
    return;
  }
  execFileSync('zip', ['-r', '-q', target, ...entries], {
    cwd: dir,
    stdio: 'pipe',
  });
}

function buildTestVariant() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qb-ff-ext-'));
  for (const entry of ENTRIES) {
    copyRecursive(path.join(SOURCE, entry), path.join(dir, entry));
  }
  fs.writeFileSync(path.join(dir, 'test-bridge.js'), BRIDGE);

  const manifestPath = path.join(dir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  for (const script of manifest.content_scripts || []) {
    script.matches = Array.from(
      new Set([...(script.matches || []), 'http://127.0.0.1/*'])
    );
  }
  manifest.content_scripts.push({
    matches: ['http://127.0.0.1/*'],
    js: ['test-bridge.js'],
    run_at: 'document_start',
  });
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');

  const zip = path.join(dir, 'queuebird-test.zip');
  zipDirectory(dir, [...ENTRIES, 'test-bridge.js'], zip);
  return { dir, zip };
}

function startFixtureServer() {
  const html = fs.readFileSync(FIXTURE, 'utf8');
  const server = http.createServer((request, response) => {
    if (request.url === '/' || request.url === '/index.html') {
      response.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
      response.end(html);
      return;
    }
    response.writeHead(404, { 'content-type': 'text/plain' });
    response.end('not found');
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

const PAGE_HELPER = `
  function probe(action, message) {
    return new Promise(function (resolve) {
      var id = 'p' + Math.random().toString(36).slice(2);
      function onMessage(event) {
        var data = event.data;
        if (!data || data.channel !== '${CHANNEL}' || data.id !== id || data.reply !== true) {
          return;
        }
        window.removeEventListener('message', onMessage);
        resolve(data.payload);
      }
      window.addEventListener('message', onMessage);
      window.postMessage(
        { channel: '${CHANNEL}', id: id, action: action, message: message },
        '*'
      );
    });
  }
`;

async function main() {
  const firefoxBinary = findFirefox();
  if (!firefoxBinary) skip('no Firefox binary (set QB_FIREFOX)');
  const geckodriver = findGeckodriver();
  if (!geckodriver) skip('no geckodriver binary (set QB_GECKODRIVER)');
  const selenium = loadSelenium();
  if (!selenium) {
    skip(
      'selenium-webdriver is not installed (npm install --no-save ' +
        '--prefix %TEMP%\\qb-ff-test geckodriver selenium-webdriver)'
    );
  }
  if (!fs.existsSync(SOURCE)) {
    skip('dist/firefox-extension is missing (run npm run package:extension)');
  }

  const { Builder } = selenium.driver;
  const firefox = selenium.firefox;

  const packageJson = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')
  );
  const { dir, zip } = buildTestVariant();
  const { server, port } = await startFixtureServer();

  const options = new firefox.Options()
    .setBinary(firefoxBinary)
    .setPreference(
      'extensions.webextensions.uuids',
      JSON.stringify({ [EXT_ID]: EXT_UUID })
    )
    .setPreference('xpinstall.signatures.required', false)
    .addArguments('-headless', '-no-remote');

  const driver = await new Builder()
    .forBrowser('firefox')
    .setFirefoxOptions(options)
    .setFirefoxService(new firefox.ServiceBuilder(geckodriver))
    .build();

  try {
    await driver.installAddon(zip, true);

    await driver.get(`http://127.0.0.1:${port}/`);
    await driver.wait(async () => {
      const count = await driver.executeScript(
        "return document.querySelectorAll('#queuebird-launcher').length"
      );
      return count === 1;
    }, 25000);
    const launcherCount = await driver.executeScript(
      "return document.querySelectorAll('#queuebird-launcher').length"
    );

    const fixtureWindow = await driver.getWindowHandle();
    await driver.findElement({ id: 'queuebird-launcher' }).click();
    await driver.wait(async () => {
      const handles = await driver.getAllWindowHandles();
      return handles.length > 1;
    }, 25000);

    const handles = await driver.getAllWindowHandles();
    const dashboardWindow = handles.find((handle) => handle !== fixtureWindow);
    if (!dashboardWindow) throw new Error('the worker did not open a dashboard tab');
    await driver.switchTo().window(dashboardWindow);
    const dashboardUrl = await driver.getCurrentUrl();
    await driver.switchTo().window(fixtureWindow);

    const ping = await driver.executeScript(
      PAGE_HELPER + "return probe('send', { type: 'queuebird:ping' });"
    );

    // Hydration may still be running right after the first message; retry.
    let pingResult = ping && ping.response;
    for (let i = 0; i < 40 && (!pingResult || pingResult.hydrated !== true); i += 1) {
      await new Promise((resolve) => setTimeout(resolve, 250));
      const again = await driver.executeScript(
        PAGE_HELPER + "return probe('send', { type: 'queuebird:ping' });"
      );
      pingResult = again && again.response;
    }

    const storage = await driver.executeScript(
      PAGE_HELPER +
        `
      return (async function () {
        var written = await probe('send', {
          type: 'queuebird:write',
          key: 'probe',
          value: { hello: 'firefox' }
        });
        var read = await probe('send', { type: 'queuebird:read', key: 'probe' });
        var list = await probe('send', { type: 'queuebird:list' });
        return { written: written, read: read, list: list };
      })();
    `
    );

    const harvest = await driver.executeScript(
      PAGE_HELPER + "return probe('harvest');"
    );
    const harvestResult = harvest && harvest.response;

    const result = {
      ok: true,
      browser: await driver.executeScript('return navigator.userAgent'),
      launcherCount,
      dashboardUrl,
      ping: pingResult,
      write: storage && storage.written && storage.written.response,
      read: storage && storage.read && storage.read.response,
      listedKeys:
        storage && storage.list && storage.list.response
          ? storage.list.response.keys
          : undefined,
      harvestOk: !!(harvestResult && harvestResult.ok),
      harvestCount:
        harvestResult && harvestResult.observations
          ? harvestResult.observations.length
          : 0,
      selectorVersion: harvestResult && harvestResult.selectorVersion,
      harvestReason: harvestResult && harvestResult.reason,
    };
    console.log(JSON.stringify(result, null, 2));

    const failures = [];
    if (launcherCount !== 1) failures.push('launcher did not mount');
    if (!dashboardUrl.startsWith(`moz-extension://${EXT_UUID}/dashboard/`)) {
      failures.push('dashboard URL was ' + dashboardUrl);
    }
    if (
      !pingResult ||
      pingResult.ok !== true ||
      pingResult.version !== packageJson.version
    ) {
      failures.push('ping failed: ' + JSON.stringify(pingResult));
    }
    if (!pingResult || pingResult.hydrated !== true) {
      failures.push('worker never hydrated');
    }
    const writeResponse = storage && storage.written && storage.written.response;
    if (!writeResponse || writeResponse.ok !== true) {
      failures.push('write failed: ' + JSON.stringify(writeResponse));
    }
    const readResponse = storage && storage.read && storage.read.response;
    if (
      !readResponse ||
      !readResponse.value ||
      readResponse.value.hello !== 'firefox'
    ) {
      failures.push('read did not return the written value');
    }
    if (!result.listedKeys || result.listedKeys.indexOf('probe') === -1) {
      failures.push('list did not include the written key');
    }
    if (!result.harvestOk || result.harvestCount < 1) {
      failures.push('harvest failed: ' + JSON.stringify(harvestResult));
    }
    if (failures.length) throw new Error(failures.join('; '));
  } finally {
    await driver.quit();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

main().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
