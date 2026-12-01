'use strict';

/**
 * Packages the unpacked MV3 extension as a zip.
 *
 * Chrome loads the unpacked `extension/` directory directly, and a store upload
 * wants a zip with `manifest.json` at its root. Only runtime files are included;
 * the extension README is not.
 *
 * Usage: node scripts/package-extension.js
 * Output: dist/queuebird-extension-<version>.zip
 *
 * This is not part of `npm run verify`: CI has `zip`, Windows local has
 * PowerShell, and neither should gate the unit suite.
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
const outFile = path.join(
  outDir,
  `queuebird-extension-${packageJson.version}.zip`
);

for (const entry of ENTRIES) {
  const full = path.join(EXTENSION, entry);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing extension entry: ${entry}`);
  }
}

fs.mkdirSync(outDir, { recursive: true });
if (fs.existsSync(outFile)) fs.rmSync(outFile);

if (process.platform === 'win32') {
  // `Compress-Archive` writes backslash entry names, which some unzip tools
  // reject. bsdtar (shipped with Windows 10+) writes a normal zip with forward
  // slashes when the output name ends in .zip.
  execFileSync('tar', ['-a', '-c', '-f', outFile, ...ENTRIES], {
    cwd: EXTENSION,
    stdio: 'inherit',
  });
} else {
  execFileSync('zip', ['-r', '-q', outFile, ...ENTRIES], {
    cwd: EXTENSION,
    stdio: 'inherit',
  });
}

const size = fs.statSync(outFile).size;
console.log(
  `Packaged ${path.relative(ROOT, outFile)} (${size} bytes).`
);
