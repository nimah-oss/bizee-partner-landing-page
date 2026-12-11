/*
 * Minimal local stand-in for the Claude Design canvas runtime.
 * Supports what these pages use: <x-dc> + <helmet>, {{ hole }} values in text
 * and attributes, <sc-if value="{{ x }}">, onClick="{{ fn }}" handlers,
 * and a DCLogic component class with state / setState / lifecycle hooks.
 */
(function () {
  'use strict';

  class DCLogic {
    constructor(props) {
      this.props = props || {};
      this.state = {};
    }
    setState(update) {
      const patch = typeof update === 'function' ? update(this.state, this.props) : update;
      this.state = Object.assign({}, this.state, patch);
      if (this.__schedule) this.__schedule();
    }
    renderVals() { return {}; }
  }
  window.DCLogic = DCLogic;

  const HOLE = /\{\{\s*([^}]+?)\s*\}\}/g;
  const WHOLE = /^\s*\{\{\s*([^}]+?)\s*\}\}\s*$/;

  function resolve(expr, vals) {
    expr = expr.trim();
    if (expr === 'true') return true;
    if (expr === 'false') return false;
    if (expr === 'null') return null;
    if (/^-?\d+(\.\d+)?$/.test(expr)) return Number(expr);
    const q = expr.match(/^(['"])(.*)\1$/);
    if (q) return q[2];
    return expr.split('.').reduce((o, k) => (o == null ? undefined : o[k]), vals);
  }

  function str(v) {
    return v == null ? '' : String(v);
  }

  function fill(node, vals) {
    // Work on a static list: nodes are replaced while we walk.
    const kids = Array.from(node.childNodes);
    for (const child of kids) {
      if (child.nodeType === Node.TEXT_NODE) {
        if (child.nodeValue.indexOf('{{') !== -1) {
          child.nodeValue = child.nodeValue.replace(HOLE, (_, e) => str(resolve(e, vals)));
        }
        continue;
      }
      if (child.nodeType !== Node.ELEMENT_NODE) continue;
      const tag = child.tagName.toLowerCase();
      if (tag === 'script' || tag === 'style') continue;

      if (tag === 'sc-if') {
        const raw = child.getAttribute('value') || '';
        const m = raw.match(WHOLE);
        const show = m ? resolve(m[1], vals) : !!raw;
        if (show) {
          fill(child, vals);
          child.replaceWith(...Array.from(child.childNodes));
        } else {
          child.remove();
        }
        continue;
      }

      for (const attr of Array.from(child.attributes)) {
        if (attr.value.indexOf('{{') === -1) continue;
        const m = attr.value.match(WHOLE);
        if (m && attr.name.startsWith('on')) {
          const fn = resolve(m[1], vals);
          child.removeAttribute(attr.name);
          if (typeof fn === 'function') {
            child.addEventListener(attr.name.slice(2), (ev) => fn(ev));
          }
          continue;
        }
        if (attr.name.startsWith('hint-')) {
          child.removeAttribute(attr.name);
          continue;
        }
        child.setAttribute(attr.name, attr.value.replace(HOLE, (_, e) => str(resolve(e, vals))));
      }
      fill(child, vals);
    }
  }

  function pathTo(el, root) {
    const path = [];
    while (el && el !== root) {
      const p = el.parentNode;
      if (!p) return null;
      path.unshift(Array.prototype.indexOf.call(p.childNodes, el));
      el = p;
    }
    return el === root ? path : null;
  }

  function nodeAt(path, root) {
    let n = root;
    for (const i of path) {
      n = n && n.childNodes[i];
    }
    return n;
  }

  function boot() {
    const host = document.querySelector('x-dc');
    if (!host) return;

    // Move <helmet> contents (fonts, styles) into <head>.
    const helmet = host.querySelector('helmet');
    if (helmet) {
      Array.from(helmet.childNodes).forEach((n) => document.head.appendChild(n));
      helmet.remove();
    }

    // Snapshot the template before any rendering.
    const template = document.createElement('template');
    template.innerHTML = host.innerHTML;
    host.style.display = 'contents';

    // Props: defaults from data-props.
    const scriptEl = document.querySelector('script[data-dc-script]');
    const props = {};
    let Component = DCLogic;
    if (scriptEl) {
      try {
        const decl = JSON.parse(scriptEl.getAttribute('data-props') || '{}');
        Object.keys(decl).forEach((k) => {
          if (k.charAt(0) !== '$' && decl[k] && 'default' in decl[k]) props[k] = decl[k].default;
        });
      } catch (e) {
        console.warn('Could not read data-props', e);
      }
      try {
        Component = new Function('DCLogic', scriptEl.textContent + '\n;return Component;')(DCLogic);
      } catch (e) {
        console.error('Component script failed', e);
      }
    }

    const instance = new Component(props);
    instance.props = props;
    let queued = false;

    function render() {
      queued = false;
      const active = document.activeElement;
      const focusPath = active && host.contains(active) ? pathTo(active, host) : null;

      const frag = template.content.cloneNode(true);
      let vals = {};
      try {
        vals = instance.renderVals() || {};
      } catch (e) {
        console.error('renderVals failed', e);
      }
      fill(frag, vals);
      host.replaceChildren(frag);

      if (focusPath) {
        const target = nodeAt(focusPath, host);
        if (target && typeof target.focus === 'function') target.focus({ preventScroll: true });
      }
    }

    instance.__schedule = function () {
      if (!queued) {
        queued = true;
        requestAnimationFrame(render);
      }
    };

    render();
    if (typeof instance.componentDidMount === 'function') instance.componentDidMount();
    window.addEventListener('pagehide', () => {
      if (typeof instance.componentWillUnmount === 'function') instance.componentWillUnmount();
    });
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
