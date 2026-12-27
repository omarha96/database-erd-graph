import { useCallback, useEffect, useState } from 'react';

const kebab = (name) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);
const variables = (colors) => Object.entries(colors).map(([name, value]) => `--${kebab(name)}: ${value};`).join(' ');

/* Turns a theme (see theme.config.js) into CSS variables on the page. Call
   it once before rendering; call it again to change the theme live. */
export function applyTheme({ separator, separatorCompact = separator, radius, controlSize, font, colors }) {
  let style = document.getElementById('ui-theme');
  if (!style) {
    style = document.createElement('style');
    style.id = 'ui-theme';
    document.head.append(style);
  }
  style.textContent = `
    :root {
      color-scheme: light;
      font-family: ${font};
      --separator: ${separator}px;
      --separator-compact: ${separatorCompact}px;
      --radius-view: ${radius.view}px;
      --radius-control: ${radius.control}px;
      --control-size: ${controlSize}px;
      ${variables(colors.light)}
    }
    [data-mode="dark"] { color-scheme: dark; ${variables(colors.dark)} }`;
}

/* The light/dark mode, kept in <html data-mode> and localStorage. The
   inline script in index.html sets it before the first paint. */
export function useColorMode(storageKey) {
  const [mode, setMode] = useState(() => document.documentElement.dataset.mode || 'light');
  useEffect(() => { document.documentElement.dataset.mode = mode; }, [mode]);
  const toggle = useCallback(() => setMode((current) => {
    const next = current === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem(storageKey, next); } catch { /* storage blocked: not remembered */ }
    return next;
  }), [storageKey]);
  return [mode, toggle];
}
