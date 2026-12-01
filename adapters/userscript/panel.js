(function (root, factory) {
  const panelApi = factory();
  if (typeof module === 'object' && module.exports) module.exports = panelApi;
  root.QueuebirdUserScriptPanel = panelApi;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * Userscript panel markup.
   *
   * The layout lives here so `main.js` keeps only wiring and behaviour. The
   * strings are static: no interpolated user data, no HTML built from storage.
   * `main.js` still owns the element ids and the action map.
   */

  const PANEL_STYLE = [
    'position:fixed',
    'z-index:99999',
    'right:8px',
    'bottom:8px',
    'width:230px',
    'font:12px/1.4 sans-serif',
    'background:#15202b',
    'color:#fff',
    'border:1px solid #38444d',
    'border-radius:10px',
    'padding:8px',
    'box-shadow:0 4px 12px rgba(0,0,0,.4)',
  ].join(';');

  const BUTTON_INPUT = [
    'width:46px',
    'background:#0b1015',
    'color:#fff',
    'border:1px solid #38444d',
    'border-radius:6px',
    'padding:2px 4px',
    'text-align:center',
  ].join(';');

  function markup() {
    return `
      <div style="display:flex;justify-content:space-between;align-items:center">
        <b>Queuebird</b>
        <span id="xbs-version" title="Installed version" style="opacity:.65;font-size:11px"></span>
        <span id="xbs-min" style="cursor:pointer;padding:0 6px">_</span>
      </div>
      <div id="xbs-body">
        <div style="display:flex;flex-wrap:wrap;gap:4px;margin:6px 0">
          <button data-a="harvest" style="flex:2">Harvest</button>
          <input id="xbs-hvn" type="number" min="0" inputmode="numeric" placeholder="all"
            title="How many NEW posts to grab. Blank = just the newly-added ones at the top. A number (e.g. 100) fast-forwards past what you already harvested and grabs that many older ones."
            style="${BUTTON_INPUT}"/>
          <button data-a="build"   style="flex:1">Build</button>
          <button data-a="run"     style="flex:1">Run</button>
        </div>
        <div style="display:flex;gap:4px;margin-bottom:6px">
          <button data-a="fixlinks" style="flex:1;background:#268">Fix Links (wrapper→original)</button>
        </div>
        <div style="display:flex;gap:4px;margin-bottom:6px;align-items:center">
          <button data-a="shuffle" style="flex:2;background:#725"
            title="Free Shuffle: fully random reorder of the whole pool (no value used).">Free Shuffle</button>
          <button data-a="spread" style="flex:2;background:#537"
            title="Spread Shuffle: uses the number box. Splits links into groups of N in the order you liked them, then deals one from a different group at a time so similar/adjacent likes land far apart.">Spread Shuffle</button>
          <input id="xbs-shufn" type="number" min="2" inputmode="numeric" placeholder="10"
            title="Spread Shuffle group size (default 10). Bigger = bigger groups; smaller spreads similar links wider apart."
            style="${BUTTON_INPUT}"/>
        </div>
        <div style="display:flex;gap:4px;margin-bottom:6px;align-items:center">
          <button data-a="like" style="flex:2;background:#b25">Like search</button>
          <input id="xbs-liken" type="number" min="1" inputmode="numeric" placeholder="50"
            title="How many posts in view to like (default 50). Run this on a SEARCH page you've filtered."
            style="${BUTTON_INPUT}"/>
          <button data-a="search" style="flex:1;background:#158">Search</button>
        </div>
        <div style="display:flex;gap:4px;margin-bottom:6px">
          <button data-a="likemode" style="flex:1;background:#555" id="xbs-likemode"
            title="Separate from posting. DRY = preview only. LIVE = actually likes (asks once per page load).">Likes: dry</button>
        </div>
        <div style="display:flex;gap:4px;margin-bottom:6px">
          <button data-a="status" style="flex:1">Status</button>
          <button data-a="timing" style="flex:1">Timing</button>
          <button data-a="clear"  style="flex:1">Clear-Q</button>
          <button data-a="stop"   style="flex:1;background:#a01">Stop</button>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px">
          <button data-a="captions" style="flex:1">Captions</button>
          <button data-a="export"   style="flex:1">Export</button>
          <button data-a="import"   style="flex:1">Import</button>
          <button data-a="delscan"  style="flex:1">Del-Scan</button>
        </div>
        <div style="display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px">
          <button data-a="undo"    style="flex:1">Undo Hv</button>
          <button data-a="remove"  style="flex:1">Remove</button>
          <button data-a="inspect" style="flex:1">Inspect</button>
          <button data-a="photos"  style="flex:1" id="xbs-photos">Photos: off</button>
        </div>
        <div style="display:flex;gap:4px;margin-bottom:6px">
          <button data-a="mixpics" style="flex:1" id="xbs-mixpics">Mix Pics: off</button>
          <button data-a="reset"   style="flex:1;background:#a01">Reset (re-harvest)</button>
        </div>
        <div style="display:flex;gap:4px;margin-bottom:6px">
          <button data-a="gento" style="flex:1;background:#275"
            title="Copy links from THIS account's pool into the browser-wide General queue (tagged), so other accounts can pull them.">To General</button>
          <button data-a="genfrom" style="flex:1;background:#275"
            title="Pull links from the General queue into THIS account's pool.">From General</button>
          <button data-a="communities" style="flex:1;background:#654"
            title="Collections of communities + a per-session posting plan.">Communities</button>
        </div>
        <div style="display:flex;gap:4px;margin-bottom:6px">
          <button data-a="commnext" style="flex:2;background:#963"
            title="Post the next planned link into its community (NOW — community posts cannot be scheduled). One tap = one post.">Post Community</button>
          <button data-a="commmode" style="flex:1;background:#555" id="xbs-commmode"
            title="DRY = show the next planned step only. LIVE = actually post (asks once per page load).">Comm: dry</button>
        </div>
        <div style="display:flex;gap:4px;margin-bottom:6px">
          <button data-a="selftest" style="flex:1;background:#26a">Self-Test (logic)</button>
          <button data-a="probe" style="flex:1;background:#1a6">Probe (run tests)</button>
        </div>
        <pre id="xbs-log" style="height:120px;overflow:auto;background:#0b1015;margin:0;padding:4px;border-radius:6px;white-space:pre-wrap"></pre>
      </div>`;
  }

  return { PANEL_STYLE, markup };
});
