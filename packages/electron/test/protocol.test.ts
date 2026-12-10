import { afterEach, describe, expect, it } from 'vite-plus/test';
import { createClient, RpcTransportError } from '@rpc-effect/client';
import { PROTOCOL_VERSION } from '@rpc-effect/core';
import {
  connectMessageType,
  defaultChannel,
  installPreloadBridge,
  messagePortLink,
} from '../src/index.js';
import { FakeWindow, makeIpcRenderer, MessageChannel } from './fakes.js';
import { appRouter } from './fixtures.js';
import { instanceOf, rejectionOf, within } from './helpers.js';
import { startApp, type App } from './setup.js';

let app: App | undefined;
afterEach(async () => {
  await app?.dispose();
  app = undefined;
});

describe('protocol version handshake', () => {
  it('rendererLink states its version and the main process accepts it', async () => {
    app = await startApp();
    const sent: Array<unknown> = [];
    app.ipcMain.on(defaultChannel, (_event, message: unknown) => sent.push(message));
    const { client } = app.renderer(3);
    await expect(client.whoami()).resolves.toBe(3);
    expect(sent).toEqual([{ type: connectMessageType, protocolVersion: PROTOCOL_VERSION }]);
  });

  it('refuses a renderer that speaks another version with a clear RpcTransportError', async () => {
    app = await startApp();
    const window = new FakeWindow();
    const uninstall = installPreloadBridge({
      ipcRenderer: makeIpcRenderer(app.ipcMain, 5),
      window,
    });
    // What a renderer bundled with another major version of rpc-effect would post.
    const { port1, port2 } = new MessageChannel();
    window.postMessage(
      { type: connectMessageType, channel: defaultChannel, protocolVersion: 99 },
      '*',
      [port2],
    );
    const client = createClient(appRouter, { link: messagePortLink(port1) });
    const error = instanceOf(await within(rejectionOf(client.whoami())), RpcTransportError);
    expect(error.reason).toBe('ProtocolVersionMismatch');
    expect(error.message).toContain('rpc-effect protocol version mismatch');
    await client.dispose();
    uninstall();
  });

  it('accepts a connect message without a version (hand-written preload bridges)', async () => {
    app = await startApp();
    const { port1, port2 } = new MessageChannel();
    makeIpcRenderer(app.ipcMain, 8).postMessage(defaultChannel, { type: connectMessageType }, [
      port2,
    ]);
    const client = createClient(appRouter, { link: messagePortLink(port1) });
    await expect(client.whoami()).resolves.toBe(8);
    await client.dispose();
  });
});
