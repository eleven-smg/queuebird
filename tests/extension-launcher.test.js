'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');

const { mountLauncher, ID } = require('../extension/src/launcher.js');

function fakeDocument() {
  const children = [];
  const body = {
    children,
    appendChild(node) {
      node.parentNode = body;
      children.push(node);
    },
    removeChild(node) {
      const index = children.indexOf(node);
      if (index !== -1) children.splice(index, 1);
      node.parentNode = null;
    },
  };

  const doc = {
    body,
    documentElement: body,
    createElement(tag) {
      return {
        tagName: String(tag).toUpperCase(),
        id: '',
        type: '',
        className: '',
        title: '',
        textContent: '',
        style: {},
        attributes: {},
        listeners: {},
        parentNode: null,
        setAttribute(name, value) {
          this.attributes[name] = String(value);
        },
        getAttribute(name) {
          return this.attributes[name];
        },
        addEventListener(type, listener) {
          (this.listeners[type] = this.listeners[type] || []).push(listener);
        },
        dispatch(type, event) {
          for (const listener of this.listeners[type] || []) listener(event);
        },
      };
    },
    getElementById(id) {
      return children.find((node) => node.id === id) || null;
    },
  };

  return doc;
}

test('mounts one accessible launcher button with fixed positioning', () => {
  const doc = fakeDocument();
  const result = mountLauncher(doc, { onOpen() {} });

  assert.equal(result.created, true);
  assert.equal(doc.body.children.length, 1);
  assert.equal(result.element.id, ID);
  assert.equal(result.element.tagName, 'BUTTON');
  assert.equal(result.element.type, 'button');
  assert.equal(result.element.textContent, 'Queuebird');
  assert.equal(result.element.getAttribute('aria-label'), 'Open Queuebird dashboard');
  assert.equal(result.element.style.position, 'fixed');
  assert.equal(result.element.style.zIndex, '2147483000');
});

test('mounting twice does not stack a second button', () => {
  const doc = fakeDocument();
  const first = mountLauncher(doc, { onOpen() {} });
  const second = mountLauncher(doc, { onOpen() {} });

  assert.equal(first.created, true);
  assert.equal(second.created, false);
  assert.equal(second.element, first.element);
  assert.equal(doc.body.children.length, 1);
});

test('a click opens the dashboard once per activation', () => {
  const doc = fakeDocument();
  let opened = 0;
  let prevented = 0;
  const result = mountLauncher(doc, {
    onOpen() {
      opened += 1;
    },
  });

  result.element.dispatch('click', {
    preventDefault() {
      prevented += 1;
    },
  });
  result.element.dispatch('click', {});

  assert.equal(opened, 2);
  assert.equal(prevented, 1);
  assert.equal(result.clicks(), 2);
});

test('remove detaches the button and a later mount creates a new one', () => {
  const doc = fakeDocument();
  const first = mountLauncher(doc, { onOpen() {} });

  first.remove();
  assert.equal(doc.body.children.length, 0);

  const second = mountLauncher(doc, { onOpen() {} });
  assert.equal(second.created, true);
  assert.equal(doc.body.children.length, 1);
});

test('a document without a mount point returns null instead of throwing', () => {
  assert.equal(mountLauncher(null), null);
  assert.equal(mountLauncher({}), null);
  assert.equal(
    mountLauncher({ createElement() {}, getElementById() {} }),
    null
  );
});

test('a missing onOpen is a no-op, not an error', () => {
  const doc = fakeDocument();
  const result = mountLauncher(doc);

  assert.doesNotThrow(() => result.element.dispatch('click', {}));
});
