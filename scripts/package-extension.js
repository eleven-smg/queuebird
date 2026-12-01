'use strict';

/**
 * Packages the extension for Chrome and Firefox.
 *
 * Chrome loads the unpacked `extension/` directory directly, and a store upload
 * wants a zip with `manifest.json` at its root. Firefox MV3 does not support
 * `background.service_worker`, so a second build swaps in `background.scripts`,
 * adds the gecko id and the `tabs` permission, and keeps everything else the
 * same.
 *
 * Usage: node scripts/package-extension.js
 * Output:
 *   dist/queuebird-extension-<version>.zip
 *   dist/firefox-extension/            (unpacked, for web-ext / about:debugging)
 *   dist/queuebird-extension-firefox-<version>.zip
 *
 * This is not part of `npm run verify`: it shells out to `zip`/`tar`, which
 * should not gate the unit suite.
 */

const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const EXTENSION = path.join(ROOT, 'extension');
const packageJson = JSON.parse(
  fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')
);

const ENTRIES = ['manifest.json', 'dashboard', 'src', 'vendor'];
const outDir = path.join(ROOT, 'dist');
const chromeZip = path.join(
  outDir,
  `queuebird-extension-${packageJson.version}.zip`
);
const firefoxDir = path.join(outDir, 'firefox-extension');
const firefoxZip = path.join(
  outDir,
  `queuebird-extension-firefox-${packageJson.version}.zip`
);

const FIREFOX_BACKGROUND = [
  'vendor/queuebird-core.js',
  'src/storage-adapter.js',
  'src/messages.js',
  'src/router.js',
  'src/worker.js',
];

function assertEntries(sourceDir) {
  for (const entry of ENTRIES) {
    if (!fs.existsSync(path.join(sourceDir, entry))) {
      throw new Error(`Missing extension entry: ${path.join(sourceDir, entry)}`);
    }
  }
}

function remove(target) {
  fs.rmSync(target, { recursive: true, force: true });
}

function copyRecursive(source, target) {
  const stat = fs.statSync(source);
  if (stat.isDirectory()) {
    fs.mkdirSync(target, { recursive: true });
    for (const name of fs.readdirSync(source)) {
      copyRecursive(path.join(source, name), path.join(target, name));
    }
    return;
  }
  fs.copyFileSync(source, target);
}

function zipDirectory(sourceDir, targetZip) {
  if (fs.existsSync(targetZip)) fs.rmSync(targetZip);
  if (process.platform === 'win32') {
    // `Compress-Archive` writes backslash entry names, which some unzip tools
    // reject. bsdtar (shipped with Windows 10+) writes forward slashes when the
    // output name ends in .zip.
    execFileSync('tar', ['-a', '-c', '-f', targetZip, ...ENTRIES], {
      cwd: sourceDir,
      stdio: 'inherit',
    });
  } else {
    execFileSync('zip', ['-r', '-q', targetZip, ...ENTRIES], {
      cwd: sourceDir,
      stdio: 'inherit',
    });
  }
}

function writeFirefoxVariant() {
  remove(firefoxDir);
  fs.mkdirSync(firefoxDir, { recursive: true });
  for (const entry of ENTRIES) {
    copyRecursive(path.join(EXTENSION, entry), path.join(firefoxDir, entry));
  }

  const manifestPath = path.join(firefoxDir, 'manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  delete manifest.minimum_chrome_version;
  manifest.background = { scripts: FIREFOX_BACKGROUND };
  manifest.browser_specific_settings = {
    gecko: {
      id: 'queuebird@eleven-smg.github.io',
      strict_min_version: '128.0',
      data_collection_permissions: { required: ['none'] },
    },
  };
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
}

function main() {
  assertEntries(EXTENSION);
  fs.mkdirSync(outDir, { recursive: true });

  zipDirectory(EXTENSION, chromeZip);
  writeFirefoxVariant();
  assertEntries(firefoxDir);
  zipDirectory(firefoxDir, firefoxZip);

  console.log(
    `Packaged ${path.relative(ROOT, chromeZip)} (${fs.statSync(chromeZip).size} bytes).`
  );
  console.log(
    `Packaged ${path.relative(ROOT, firefoxZip)} (${fs.statSync(firefoxZip).size} bytes).`
  );
  console.log(
    `Firefox source directory: ${path.relative(ROOT, firefoxDir)}.`
  );
}

main();
