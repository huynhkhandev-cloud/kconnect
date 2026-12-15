import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { io as createClient, type Socket } from 'socket.io-client';
import { InMemorySocketPubSubBus, RedisIoAdapter } from './redis-io.adapter';

function closeHttpIfOpen(server: HttpServer): Promise<void> {
  if (!server.listening) return Promise.resolve();
  return new Promise<void>((resolve) => {
    server.close(() => resolve());
  });
}

describe('T4.9.1 RedisIoAdapter cross-instance Socket.IO fan-out & environment isolation', () => {
  jest.setTimeout(15_000);

  it('delivers room events from Instance A to a client on Instance B while isolating prefixes', async () => {
    const bus = new InMemorySocketPubSubBus();

    const httpA = createServer();
    const httpB = createServer();
    const httpStaging = createServer();

    await Promise.all([
      new Promise<void>((resolve) => httpA.listen(0, '127.0.0.1', resolve)),
      new Promise<void>((resolve) => httpB.listen(0, '127.0.0.1', resolve)),
      new Promise<void>((resolve) => httpStaging.listen(0, '127.0.0.1', resolve)),
    ]);

    const portA = (httpA.address() as AddressInfo).port;
    const portB = (httpB.address() as AddressInfo).port;
    const portStaging = (httpStaging.address() as AddressInfo).port;

    const adapterA = new RedisIoAdapter(httpA, {
      keyPrefix: 'kconnect:prod:',
      instanceId: 'api-prod-1',
      pubSubBus: bus,
    });
    const adapterB = new RedisIoAdapter(httpB, {
      keyPrefix: 'kconnect:prod:',
      instanceId: 'api-prod-2',
      pubSubBus: bus,
    });
    const adapterStaging = new RedisIoAdapter(httpStaging, {
      keyPrefix: 'kconnect:staging:',
      instanceId: 'api-staging-1',
      pubSubBus: bus,
    });

    expect((await adapterA.connectToRedis()).mode).toBe('pubsub_bus');
    expect((await adapterB.connectToRedis()).mode).toBe('pubsub_bus');
    expect((await adapterStaging.connectToRedis()).mode).toBe('pubsub_bus');

    const ioA = adapterA.createIOServer(0);
    const ioB = adapterB.createIOServer(0);
    const ioStaging = adapterStaging.createIOServer(0);

    for (const io of [ioA, ioB, ioStaging]) {
      io.of('/agent').on('connection', (sock) => {
        void sock.join('board');
      });
    }

    const clientB: Socket = createClient(`http://127.0.0.1:${portB}/agent`, {
      transports: ['websocket'],
      reconnection: false,
    });
    const clientStaging: Socket = createClient(`http://127.0.0.1:${portStaging}/agent`, {
      transports: ['websocket'],
      reconnection: false,
    });

    try {
      await Promise.all([
        new Promise<void>((resolve, reject) => {
          clientB.once('connect', resolve);
          clientB.once('connect_error', reject);
        }),
        new Promise<void>((resolve, reject) => {
          clientStaging.once('connect', resolve);
          clientStaging.once('connect_error', reject);
        }),
      ]);
      await new Promise((resolve) => setTimeout(resolve, 40));

      const stagingReceived: unknown[] = [];
      clientStaging.on('board.updated', (p: unknown) => stagingReceived.push(p));

      const receivedOnB = new Promise<{ ticket_id: string }>((resolve) => {
        clientB.once('board.updated', (payload: { ticket_id: string }) => resolve(payload));
      });

      // Emit on Instance A -> delivered to client connected to Instance B
      adapterA.broadcastAcrossInstances(ioA, '/agent', 'board', 'board.updated', {
        ticket_id: 't-cross-instance',
      });

      const payload = await receivedOnB;
      expect(payload.ticket_id).toBe('t-cross-instance');

      await new Promise((resolve) => setTimeout(resolve, 40));
      expect(stagingReceived).toHaveLength(0);
      expect(portA).toBeGreaterThan(0);
    } finally {
      clientB.disconnect();
      clientStaging.disconnect();
      await Promise.all([
        adapterA.dispose(),
        adapterB.dispose(),
        adapterStaging.dispose(),
        ioA.close(),
        ioB.close(),
        ioStaging.close(),
      ]);
      await Promise.all([
        closeHttpIfOpen(httpA),
        closeHttpIfOpen(httpB),
        closeHttpIfOpen(httpStaging),
      ]);
    }
  });
});
