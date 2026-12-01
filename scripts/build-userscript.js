'use strict';

/**
 * Builds the shipped userscript from `adapters/userscript/main.js` plus the
 * compiled core bundle.
 *
 * The installed artifact path (`src/x-bulk-scheduler.user.js`) and its update
 * URL must not change, so the generated file is committed. The core bundle is
 * injected after the UserScript metadata block and between stable markers, and
 * the whole file is written with LF so two runs produce identical bytes.
 *
 * Usage:
 *   node scripts/build-userscript.js           write the artifact
 *   node scripts/build-userscript.js --check   fail if the artifact is stale
 */

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SOURCE = path.join(ROOT, 'adapters', 'userscript', 'main.js');
const CORE = path.join(ROOT, 'dist', 'queuebird-core.js');
const OUT_FILE = path.join(ROOT, 'src', 'x-bulk-scheduler.user.js');

const BEGIN = '/* >>> Queuebird core bundle (generated) >>> */';
const END = '/* <<< Queuebird core bundle <<< */';
const ADAPTER_BEGIN = '/* >>> Queuebird adapter modules (generated) >>> */';
const ADAPTER_END = '/* <<< Queuebird adapter modules <<< */';

const ADAPTERS = [
  path.join(ROOT, 'adapters', 'userscript', 'storage.js'),
  path.join(ROOT, 'adapters', 'userscript', 'profiles.js'),
  path.join(ROOT, 'adapters', 'userscript', 'pool.js'),
  path.join(ROOT, 'adapters', 'userscript', 'dom.js'),
  path.join(ROOT, 'adapters', 'userscript', 'panel.js'),
  path.join(ROOT, 'adapters', 'userscript', 'schedule.js'),
];

function normalize(text) {
  return text.replace(/\r\n/g, '\n');
}

function readRequired(file, label) {
  try {
    return normalize(fs.readFileSync(file, 'utf8'));
  } catch (error) {
    throw new Error(`${label} is missing (${file}); run npm run build first.`);
  }
}

function findHeaderEnd(source) {
  const marker = '// ==/UserScript==';
  const index = source.indexOf(marker);
  if (index === -1) throw new Error('adapters/userscript/main.js has no closed UserScript header');
  return index + marker.length;
}

/**
 * Returns `{ code, coreBytes }` for a source and core bundle. The source must
 * not already contain the core markers: injecting twice would ship two copies
 * of every core module.
 */
function buildFrom(sourceInput, coreInput, adapterInputs) {
  const source = normalize(sourceInput);
  const core = normalize(coreInput);
  const adapters = (Array.isArray(adapterInputs) ? adapterInputs : []).map(normalize);

  if (source.includes(BEGIN) || source.includes(END)) {
    throw new Error('source already contains the core bundle markers');
  }
  if (source.includes(ADAPTER_BEGIN) || source.includes(ADAPTER_END)) {
    throw new Error('source already contains the adapter markers');
  }

  const headerEnd = findHeaderEnd(source);
  const head = source.slice(0, headerEnd);
  const body = source.slice(headerEnd).replace(/^\n*/, '');

  const chunks = [
    head,
    '\n\n',
    BEGIN + '\n',
    core.replace(/\n$/, '') + '\n',
    END + '\n',
  ];
  if (adapters.length > 0) {
    chunks.push('\n', ADAPTER_BEGIN + '\n');
    chunks.push(adapters.map((text) => text.replace(/\n$/, '') + '\n').join('\n'));
    chunks.push(ADAPTER_END + '\n');
  }
  chunks.push('\n', body, body.endsWith('\n') ? '' : '\n');

  return { code: chunks.join(''), coreBytes: Buffer.byteLength(core) };
}

function buildUserscript() {
  return buildFrom(
    readRequired(SOURCE, 'userscript source'),
    readRequired(CORE, 'core bundle'),
    ADAPTERS.map((file) => readRequired(file, 'adapter module'))
  );
}

function writeUserscript(code) {
  fs.mkdirSync(path.dirname(OUT_FILE), { recursive: true });
  fs.writeFileSync(OUT_FILE, code, 'utf8');
}

function main(argv) {
  const check = argv.includes('--check');
  const { code, coreBytes } = buildUserscript();

  if (check) {
    let current = null;
    try {
      current = normalize(fs.readFileSync(OUT_FILE, 'utf8'));
    } catch (_) {
      // Reported as stale below.
    }
    if (current !== code) {
      console.error('src/x-bulk-scheduler.user.js is stale; run npm run build.');
      process.exitCode = 1;
      return;
    }
    console.log(`Userscript is current (core ${coreBytes} bytes).`);
    return;
  }

  writeUserscript(code);
  console.log(
    `Built src/x-bulk-scheduler.user.js (${Buffer.byteLength(code)} bytes, core ${coreBytes} bytes).`
  );
}

if (require.main === module) main(process.argv.slice(2));

module.exports = {
  buildFrom,
  buildUserscript,
  writeUserscript,
  OUT_FILE,
  SOURCE,
  BEGIN,
  END,
  ADAPTER_BEGIN,
  ADAPTER_END,
};
