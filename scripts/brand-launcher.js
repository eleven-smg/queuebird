'use strict';

/**
 * Brand launcher: one Chrome instance per brand/client.
 *
 * Chrome cannot use a different proxy per tab or per extension profile, so
 * the working model (owner decision, 2026-12) is one Chrome instance per
 * brand, each with its own `--user-data-dir` (its own cookies, extensions and
 * Queuebird storage) and its own `--proxy-server`. This script prints the
 * exact command for one brand and can write a double-clickable .cmd file.
 *
 * Usage:
 *   node scripts/brand-launcher.js --name "Acme" --proxy http=proxy.example.com:8080 --dir "C:\qb-brands\acme"
 *   node scripts/brand-launcher.js --name "Acme" --proxy socks5=10.0.0.1:1080 --dir "C:\qb-brands\acme" --write
 *   node scripts/brand-launcher.js --help
 *
 * After launching, install Queuebird in that window (chrome://extensions),
 * add the brand's profile in Accounts, and set the same proxy on the profile:
 * the extension then refuses live actions whenever the browser proxy does
 * not match the profile (reason `proxy-mismatch`), which is the guard that
 * keeps one brand's traffic from leaving through the wrong exit.
 *
 * No credentials: a proxy that needs a user/password cannot be expressed in
 * --proxy-server safely; use an IP-allowlisted proxy instead.
 */

const PROXY_TYPES = Object.freeze(['http', 'https', 'socks5', 'socks4']);
const HOST_PATTERN = /^[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?(?:\.[a-zA-Z0-9](?:[a-zA-Z0-9-]*[a-zA-Z0-9])?)*$/;

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeStem(name) {
  const stem = String(name)
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, '-')
    .replace(/^[-.]+|[-.]+$/g, '');
  return stem.length > 0 ? stem.slice(0, 60) : 'brand';
}

/**
 * buildLaunchCommand(input) -> { ok, command, fileStem, reason }
 *
 * `proxy` is '' (direct) or `type=host:port`. `dir` is the per-brand
 * `--user-data-dir`. `chromePath` defaults to `chrome` and is resolved by
 * the shell. The command is a single cmd.exe line; quote every path.
 */
function buildLaunchCommand(input) {
  const source = isRecord(input) ? input : {};

  let name;
  let dir;
  let chromePath;
  let proxyText;
  try {
    name = source.name;
    dir = source.dir;
    chromePath = source.chromePath;
    proxyText = source.proxy;
  } catch (_) {
    return { ok: false, command: null, fileStem: null, reason: 'invalid-input' };
  }

  if (typeof name !== 'string' || name.trim().length === 0 || name.trim().length > 40) {
    return { ok: false, command: null, fileStem: null, reason: 'invalid-name' };
  }
  name = name.trim();

  if (typeof chromePath !== 'string' || chromePath.trim().length === 0) {
    chromePath = 'chrome';
  } else {
    chromePath = chromePath.trim();
  }

  if (typeof dir !== 'string' || dir.trim().length === 0 || dir.trim().length > 200) {
    return { ok: false, command: null, fileStem: null, reason: 'invalid-dir' };
  }
  dir = dir.trim();
  if (!/[\\/]/.test(dir)) {
    return { ok: false, command: null, fileStem: null, reason: 'invalid-dir' };
  }

  let proxyFlag = '';
  if (proxyText !== undefined && proxyText !== null && String(proxyText).trim() !== '') {
    const text = String(proxyText).trim();
    const match = text.match(/^([a-z0-9]+)=([^:]+):(\d{1,5})$/);
    if (!match) {
      return { ok: false, command: null, fileStem: null, reason: 'invalid-proxy' };
    }
    const type = match[1];
    const host = match[2];
    const port = Number(match[3]);
    if (!PROXY_TYPES.includes(type)) {
      return { ok: false, command: null, fileStem: null, reason: 'invalid-proxy' };
    }
    if (!HOST_PATTERN.test(host) || host.length > 253) {
      return { ok: false, command: null, fileStem: null, reason: 'invalid-proxy' };
    }
    if (!Number.isInteger(port) || port < 1 || port > 65535) {
      return { ok: false, command: null, fileStem: null, reason: 'invalid-proxy' };
    }
    proxyFlag = ' --proxy-server="' + type + '://' + host + ':' + port + '"';
  }

  const command =
    '"' + chromePath + '" --user-data-dir="' + dir + '"' + proxyFlag;
  return { ok: true, command, fileStem: sanitizeStem(name), reason: 'ok' };
}

function printHelp() {
  console.log(
    [
      'Brand launcher: prints the Chrome command for one brand/client.',
      '',
      'Options:',
      '  --name "Acme"          brand name (also names the .cmd file)',
      '  --proxy http=host:port proxy for this brand (http/https/socks5/socks4);',
      '                         omit for a direct connection',
      '  --dir "C:\\qb-brands\\acme"  the per-brand --user-data-dir (required)',
      '  --chrome "C:\\...\\chrome.exe"  Chrome path (default: chrome)',
      '  --write                also write Brand-<name>.cmd in this folder',
      '',
      'Then in that window: install Queuebird, add the brand profile in',
      'Accounts, and set the same proxy on the profile so the live guard can',
      'verify the browser proxy before every action.',
    ].join('\n')
  );
}

function parseArgs(argv) {
  const args = {};
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (!arg.startsWith('--')) continue;
    const key = arg.slice(2);
    if (key === 'write' || key === 'help') {
      args[key] = true;
      continue;
    }
    const value = argv[index + 1];
    if (value !== undefined && !value.startsWith('--')) {
      args[key] = value;
      index += 1;
    }
  }
  return args;
}

function main(argv) {
  const args = parseArgs(argv);
  if (args.help) {
    printHelp();
    return;
  }

  const built = buildLaunchCommand({
    name: args.name,
    proxy: args.proxy,
    dir: args.dir,
    chromePath: args.chrome,
  });
  if (!built.ok) {
    console.error('Refused (' + built.reason + '):');
    console.error(
      '  --name up to 40 characters; --dir an absolute path; --proxy type=host:port'
    );
    process.exitCode = 1;
    return;
  }

  console.log(built.command);
  if (args.write) {
    const fs = require('node:fs');
    const path = require('node:path');
    const file = path.join(process.cwd(), 'Brand-' + built.fileStem + '.cmd');
    fs.writeFileSync(
      file,
      '@echo off\r\nstart "" ' + built.command + '\r\n',
      'utf8'
    );
    console.log('Wrote ' + file);
  }
}

if (require.main === module) main(process.argv.slice(2));

module.exports = { buildLaunchCommand, sanitizeStem, PROXY_TYPES };
