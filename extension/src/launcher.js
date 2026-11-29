(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.QueuebirdLauncher = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /**
   * The single control Queuebird adds to an X page.
   *
   * It is a launcher, not an action: clicking it opens the dashboard and never
   * touches the queue, the composer or the account. The element is a real
   * button, so Enter and Space work without extra handlers.
   *
   * The document is injected so the mount can be tested without a browser.
   */

  const ID = 'queuebird-launcher';

  const STYLE = {
    position: 'fixed',
    right: '16px',
    bottom: '16px',
    zIndex: '2147483000',
    padding: '8px 12px',
    borderRadius: '999px',
    border: '1px solid rgba(255, 255, 255, 0.25)',
    background: '#0f1419',
    color: '#ffffff',
    font: '600 13px/1.2 system-ui, -apple-system, sans-serif',
    cursor: 'pointer',
    boxShadow: '0 4px 16px rgba(0, 0, 0, 0.35)',
  };

  function mountLauncher(doc, options) {
    if (!doc || typeof doc.createElement !== 'function') return null;

    const existing = typeof doc.getElementById === 'function' ? doc.getElementById(ID) : null;
    if (existing) {
      return {
        element: existing,
        created: false,
        remove: function remove() {
          // Someone else owns the mounted element; leave it alone.
        },
      };
    }

    const opts = options && typeof options === 'object' ? options : {};
    const onOpen = typeof opts.onOpen === 'function' ? opts.onOpen : function noop() {};

    const host = doc.body || doc.documentElement;
    if (!host || typeof host.appendChild !== 'function') return null;

    const button = doc.createElement('button');
    button.id = ID;
    button.type = 'button';
    button.className = 'queuebird-launcher';
    button.textContent = 'Queuebird';
    button.title = 'Open Queuebird';
    button.setAttribute('aria-label', 'Open Queuebird dashboard');
    button.setAttribute('data-queuebird-launcher', '');
    for (const [property, value] of Object.entries(STYLE)) {
      button.style[property] = value;
    }

    let opened = 0;
    button.addEventListener('click', function onClick(event) {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      opened += 1;
      onOpen();
    });

    host.appendChild(button);

    return {
      element: button,
      created: true,
      clicks: function clicks() {
        return opened;
      },
      remove: function remove() {
        if (button.parentNode && typeof button.parentNode.removeChild === 'function') {
          button.parentNode.removeChild(button);
        }
      },
    };
  }

  return { mountLauncher, ID };
});
