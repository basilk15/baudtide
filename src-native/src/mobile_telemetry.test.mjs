import { readFileSync } from 'node:fs';
import { JSDOM } from 'jsdom';
import { expect, it } from 'vitest';

function companionPage(scope) {
  const backend = readFileSync(new URL('./backend.rs', import.meta.url), 'utf8');
  const pattern = scope === 'workspace'
    ? /fn mobile_workspace_share_page\(\) -> String\s*\{\s*render_mobile_page\(\s*r(#+)"([\s\S]*?)"\1/
    : /const MOBILE_SHARE_PAGE: &str = r(#+)"([\s\S]*?)"\1;/;
  const template = backend.match(pattern)?.[2];
  const panel = backend.match(/const MOBILE_TELEMETRY_PANEL: &str = r(#+)"([\s\S]*?)"\1;/)?.[2];
  if (!template || !panel) throw new Error('Could not read the embedded companion page and telemetry panel.');
  const script = readFileSync(new URL('./mobile_telemetry.js', import.meta.url), 'utf8');
  return template
    .replace('<!-- BAUDTIDE_MOBILE_TELEMETRY_PANEL -->', () => panel)
    .replace('/* BAUDTIDE_MOBILE_TELEMETRY_SCRIPT */', () => script);
}

function openCompanion(scope, configureWindow) {
  let socket;
  const { window } = new JSDOM(companionPage(scope), {
    url: `http://127.0.0.1:1234/${scope}/test`,
    runScripts: 'dangerously',
    pretendToBeVisual: true,
    beforeParse(window) {
      window.matchMedia = () => ({ matches: true });
      window.WebSocket = class {
        constructor() { socket = this; }
        close() {}
      };
      configureWindow?.(window);
    },
  });
  return { window, socket };
}

it('plots the selected workspace terminal even when another terminal reports first', async () => {
  const { window, socket } = openCompanion('workspace');
  try {
    const { document } = window;
    await new Promise((resolve) => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
    const send = (message) => socket.onmessage({ data: JSON.stringify(message) });
    const sessions = [
      { sessionId: 'a', sessionName: 'Board A', port: '/dev/ttyUSB0', state: 'connected' },
      { sessionId: 'b', sessionName: 'Board B', port: '/dev/ttyUSB1', state: 'connected' },
    ];
    send({ type: 'snapshot', sessions });
    send({ type: 'data', sequence: 1, event: { sessionId: 'b', sequence: 1, text: 'voltage=8\nvoltage=9\n' } });
    send({ type: 'data', sequence: 2, event: { sessionId: 'a', sequence: 1, text: 'temperature=24\ntemperature=25\n' } });
    await new Promise((resolve) => window.requestAnimationFrame(resolve));

    const chart = document.querySelector('[data-telemetry-unit]');
    expect(document.querySelector('#stream-title').textContent).toBe('Board A');
    expect(document.querySelector('#stream').textContent).toContain('temperature=25');
    expect(chart.textContent).toBe('temperature');

    document.querySelectorAll('#sessions button')[1].click();
    expect(document.querySelector('#stream').textContent).toContain('voltage=9');
    expect(chart.textContent).toBe('voltage');
  } finally {
    window.close();
  }
});

it.each([['CSV', ','], ['TSV', '\t']])('keeps scientific-notation readings under their %s columns', async (_format, delimiter) => {
  const { window, socket } = openCompanion('workspace');
  try {
    const { document } = window;
    await new Promise((resolve) => document.addEventListener('DOMContentLoaded', resolve, { once: true }));
    const send = (message) => socket.onmessage({ data: JSON.stringify(message) });
    send({ type: 'snapshot', sessions: [{ sessionId: 'a', sessionName: 'Board A', port: '/dev/ttyUSB0', state: 'connected' }] });
    const rows = [
      ['ADC1 [V]', 'e3 (A)', '3.3V'],
      ['"1e-3"', '+2E-3', '-3.2e+1'],
      ['0.004', '0.005', '-12'],
      ['0.005', '0.006', '-10'],
    ];
    const text = rows.map((cells) => cells.join(delimiter)).join('\n') + '\n';
    send({ type: 'data', sequence: 1, event: { sessionId: 'a', sequence: 1, text } });
    await new Promise((resolve) => window.requestAnimationFrame(resolve));

    const fields = [...document.querySelectorAll('[data-telemetry-fields] button')];
    expect(fields.map((field) => field.getAttribute('aria-label'))).toEqual(['Show ADC1 graph', 'Show e3 graph', 'Show 3.3V graph']);
    expect(document.querySelector('[data-telemetry-sample-count]').textContent).toBe('3 samples');
  } finally {
    window.close();
  }
});

it('copies and downloads the displayed log while later events are buffered during Pause', async () => {
  let copied;
  let downloaded;
  const { window, socket } = openCompanion('share', (window) => {
    window.fetch = async () => ({ ok: true, json: async () => ({ controlEnabled: false }) });
    window.document.execCommand = () => {
      copied = window.document.querySelector('textarea[readonly]').value;
      return true;
    };
    window.Blob = Blob;
    window.URL.createObjectURL = (blob) => { downloaded = blob; return 'blob:test'; };
    window.URL.revokeObjectURL = () => {};
    window.HTMLAnchorElement.prototype.click = () => {};
  });

  try {
    const { document } = window;
    const send = (sequence, text) => socket.onmessage({ data: JSON.stringify({
      sessionId: 'a', sequence, timestamp: '2026-12-01T00:00:00Z', text, bytes: [],
    }) });
    socket.onopen();
    send(1, 'Before pause');
    await new Promise((resolve) => window.requestAnimationFrame(resolve));
    document.querySelector('#pause').click();
    send(2, 'After pause');
    expect(document.querySelector('#log').textContent).toContain('Before pause');
    expect(document.querySelector('#log').textContent).not.toContain('After pause');

    document.querySelector('#copy-visible').click();
    document.querySelector('#export-format').value = 'json';
    document.querySelector('#download-visible').click();
    expect.soft(copied).toContain('Before pause');
    expect.soft(copied).not.toContain('After pause');
    expect.soft(copied).toContain('Events: 1 of 1 retained');
    expect(JSON.parse(await downloaded.text())).toMatchObject({
      view: { visibleEventCount: 1, retainedEventCount: 1 },
      events: [{ sequence: 1, text: 'Before pause' }],
    });

    document.querySelector('#pause').click();
    expect(document.querySelector('#log').textContent).toContain('After pause');
  } finally {
    window.close();
  }
});
