// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { MobileShareInfo, MobileWorkspaceShareInfo } from '../../lib/serial/serial';
import { MobileShareScreen, type MobileShareSession } from './MobileShareScreen';

const sessions: MobileShareSession[] = [
  { id: 'a', sessionName: 'Board A', port: '/dev/ttyUSB0', native: true, connectionState: 'connected' },
  { id: 'b', sessionName: 'Board B', port: '/dev/ttyUSB1', native: true, connectionState: 'connected' },
];
const shareA: MobileShareInfo = {
  sessionId: 'a', url: 'http://192.168.1.2:40101/share/a', host: '192.168.1.2', port: 40101, clientCount: 1, enabled: true, controlEnabled: true,
};
const shareB: MobileShareInfo = {
  sessionId: 'b', url: 'http://192.168.1.2:40102/share/b', host: '192.168.1.2', port: 40102, clientCount: 0, enabled: true, controlEnabled: false,
};
const workspaceShare: MobileWorkspaceShareInfo = {
  url: 'http://192.168.1.2:40103/workspace/share', host: '192.168.1.2', port: 40103, clientCount: 0, sessionCount: 2, enabled: true,
};

let host: HTMLDivElement;
let root: Root;
let shares: Map<string, MobileShareInfo | Promise<MobileShareInfo>>;
let pendingStart: Promise<MobileShareInfo> | undefined;

beforeEach(() => {
  shares = new Map();
  pendingStart = undefined;
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('baudtideDesktop', {
    listen: () => () => undefined,
    async invoke(command: string, args?: { sessionId: string }) {
      if (command === 'get_mobile_workspace_share_status') return workspaceShare;
      if (!args) throw new Error(`Unexpected desktop command: ${command}`);
      const { sessionId } = args;
      if (command === 'start_mobile_share' && pendingStart) {
        const share = await pendingStart;
        shares.set(sessionId, share);
        return share;
      }
      if (command === 'stop_mobile_share') shares.delete(sessionId);
      if (command === 'get_mobile_share_status' || command === 'stop_mobile_share') {
        return shares.get(sessionId) ?? { sessionId, url: '', host: '', port: 0, clientCount: 0, enabled: false, controlEnabled: false };
      }
      throw new Error(`Unexpected desktop command: ${command}`);
    },
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

function TestScreen() {
  const [selectedSessionId, setSelectedSessionId] = useState('a');
  return <MobileShareScreen nativeEnabled sessions={sessions} selectedSessionId={selectedSessionId} onSelectSession={setSelectedSessionId} />;
}

function deferredShare() {
  let resolve!: (share: MobileShareInfo) => void;
  const promise = new Promise<MobileShareInfo>((complete) => { resolve = complete; });
  return { promise, resolve };
}

async function clickButton(label: string) {
  const button = [...host.querySelectorAll<HTMLButtonElement>('button')].find((item) => item.textContent?.trim().startsWith(label));
  if (!button) throw new Error(`Missing button: ${label}`);
  await act(async () => button.click());
}

const links = () => [...host.querySelectorAll('code')].map((item) => item.textContent);

it('shows only the workspace link while a newly selected terminal’s status is loading', async () => {
  const boardBStatus = deferredShare();
  shares.set('a', shareA);
  shares.set('b', boardBStatus.promise);
  await act(async () => root.render(<TestScreen />));
  expect(links()).toEqual([workspaceShare.url, shareA.url]);

  await clickButton('Board B');
  expect(links()).toEqual([workspaceShare.url]);
  expect(host.querySelector('[aria-label="Disable remote control"]')).toBeNull();
  await act(async () => boardBStatus.resolve(shareB));
  expect(links()).toEqual([workspaceShare.url, shareB.url]);

  await clickButton('Board A');
  expect(links()).toEqual([workspaceShare.url, shareA.url]);
});

it('keeps a late create response with the terminal that started it', async () => {
  const boardAStart = deferredShare();
  pendingStart = boardAStart.promise;
  shares.set('b', shareB);
  await act(async () => root.render(<TestScreen />));

  await clickButton('Create mobile link');
  await clickButton('Board B');
  await act(async () => boardAStart.resolve({ ...shareA, clientCount: 0, controlEnabled: false }));
  expect(links()).toEqual([workspaceShare.url, shareB.url]);

  await clickButton('Board A');
  expect(links()).toEqual([workspaceShare.url, shareA.url]);
});

it('keeps a workspace link manageable after the last terminal closes', async () => {
  const connect = vi.fn();
  await act(async () => root.render(
    <MobileShareScreen nativeEnabled sessions={[]} selectedSessionId={null} onSelectSession={() => {}}
      onRequestConnection={connect} />,
  ));
  expect(links()).toEqual([workspaceShare.url]);
  const revoke = host.querySelector('[aria-label="Revoke workspace link"]');
  expect(revoke).not.toBeNull();
  expect(revoke?.closest('[hidden]')).toBeNull();
  expect(host.querySelector('.sd-mobile-share-terminal-card')).toBeNull();
  await clickButton('New terminal');
  expect(connect).toHaveBeenCalledOnce();
});
