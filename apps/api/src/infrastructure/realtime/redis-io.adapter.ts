import { EventEmitter } from 'node:events';
import type { INestApplicationContext } from '@nestjs/common';
import { Logger } from '@nestjs/common';
import { IoAdapter } from '@nestjs/platform-socket.io';
import type { Server, ServerOptions } from 'socket.io';

export interface SocketPubSubMessage {
  originId: string;
  namespace: string;
  room: string | null;
  event: string;
  args: unknown[];
}

/**
 * Pluggable Pub/Sub transport for cross-instance Socket.IO fan-out.
 * Production uses Redis Pub/Sub (via `@socket.io/redis-adapter` + `ioredis` when installed);
 * multi-instance tests can inject `InMemoryPubSubBus` to prove cross-instance event delivery.
 */
export interface SocketPubSubBus {
  publish(channel: string, message: SocketPubSubMessage): void;
  subscribe(channel: string, listener: (message: SocketPubSubMessage) => void): () => void;
}

export class InMemorySocketPubSubBus implements SocketPubSubBus {
  private readonly emitter = new EventEmitter();

  publish(channel: string, message: SocketPubSubMessage): void {
    this.emitter.emit(channel, message);
  }

  subscribe(channel: string, listener: (message: SocketPubSubMessage) => void): () => void {
    this.emitter.on(channel, listener);
    return () => {
      this.emitter.off(channel, listener);
    };
  }
}

export interface RedisIoAdapterOptions {
  redisUrl?: string;
  keyPrefix: string;
  instanceId?: string;
  pubSubBus?: SocketPubSubBus;
}

type SocketIoAdapterFactory = (nsp: unknown) => unknown;

/**
 * Socket.IO scale-out adapter (S4.9 / T4.9.1):
 * - When `REDIS_URL` is configured and `@socket.io/redis-adapter` + `ioredis` are installed,
 *   attaches Redis pub/sub adapter scoped by `REDIS_KEY_PREFIX`.
 * - When a `SocketPubSubBus` is supplied (e.g., multi-instance contract tests), bridges
 *   namespace room broadcasts across separate Socket.IO Server instances with key-prefix isolation.
 * - Otherwise operates cleanly as a single-instance in-memory adapter.
 */
export class RedisIoAdapter extends IoAdapter {
  private readonly redisLogger = new Logger(RedisIoAdapter.name);
  private adapterConstructor: SocketIoAdapterFactory | null = null;
  private readonly cleanups: Array<() => Promise<void> | void> = [];
  private readonly instanceId: string;

  constructor(
    appOrHttpServer: INestApplicationContext | object,
    private readonly options: RedisIoAdapterOptions,
  ) {
    super(appOrHttpServer);
    this.instanceId = options.instanceId ?? `inst_${Math.random().toString(36).slice(2, 10)}`;
  }

  async connectToRedis(): Promise<{ mode: 'redis' | 'pubsub_bus' | 'memory' }> {
    if (this.options.pubSubBus) {
      return { mode: 'pubsub_bus' };
    }

    if (!this.options.redisUrl) {
      return { mode: 'memory' };
    }

    try {
      const redisAdapterPkg = '@socket.io/redis-adapter';
      const ioredisPkg = 'ioredis';
      const [{ createAdapter }, ioredisMod] = (await Promise.all([
        import(/* webpackIgnore: true */ redisAdapterPkg),
        import(/* webpackIgnore: true */ ioredisPkg),
      ])) as [
        {
          createAdapter: (
            pub: unknown,
            sub: unknown,
            opts?: { key?: string },
          ) => SocketIoAdapterFactory;
        },
        { default: new (url: string) => { duplicate(): unknown; quit(): Promise<unknown> } },
      ];

      const RedisCtor = ioredisMod.default;
      const pubClient = new RedisCtor(this.options.redisUrl);
      const subClient = pubClient.duplicate() as { quit(): Promise<unknown> };

      this.adapterConstructor = createAdapter(pubClient, subClient, {
        key: `${this.options.keyPrefix}socket.io`,
      });
      this.cleanups.push(async () => {
        await Promise.allSettled([pubClient.quit(), subClient.quit()]);
      });
      this.redisLogger.log(
        { keyPrefix: this.options.keyPrefix },
        'Socket.IO Redis pub/sub adapter enabled',
      );
      return { mode: 'redis' };
    } catch (err) {
      this.redisLogger.warn(
        { err },
        'REDIS_URL is set but @socket.io/redis-adapter/ioredis packages are not installed; using in-memory Socket.IO adapter',
      );
      return { mode: 'memory' };
    }
  }

  override createIOServer(port: number, options?: ServerOptions): Server {
    const server = super.createIOServer(port, options);
    if (this.adapterConstructor) {
      server.adapter(this.adapterConstructor as Parameters<Server['adapter']>[0]);
    }
    if (this.options.pubSubBus) {
      this.attachPubSubBridge(server, this.options.pubSubBus);
    }
    return server;
  }

  private attachPubSubBridge(server: Server, bus: SocketPubSubBus): void {
    const channel = `${this.options.keyPrefix}socket.io:broadcast`;

    const unsubscribe = bus.subscribe(channel, (msg) => {
      if (msg.originId === this.instanceId) return;
      const nsp = server.of(msg.namespace);
      if (msg.room) {
        nsp.to(msg.room).emit(msg.event, ...msg.args);
      } else {
        nsp.emit(msg.event, ...msg.args);
      }
    });
    this.cleanups.push(unsubscribe);
  }

  /**
   * Publishes a namespace/room broadcast onto the shared bus so peer instances deliver it
   * to their locally connected sockets.
   */
  broadcastAcrossInstances(
    server: Server,
    namespace: string,
    room: string | null,
    event: string,
    ...args: unknown[]
  ): void {
    const nsp = server.of(namespace);
    if (room) {
      nsp.to(room).emit(event, ...args);
    } else {
      nsp.emit(event, ...args);
    }

    if (this.options.pubSubBus) {
      const channel = `${this.options.keyPrefix}socket.io:broadcast`;
      this.options.pubSubBus.publish(channel, {
        originId: this.instanceId,
        namespace,
        room,
        event,
        args,
      });
    }
  }

  override async dispose(): Promise<void> {
    while (this.cleanups.length > 0) {
      const fn = this.cleanups.pop();
      if (fn) await fn();
    }
    await super.dispose();
  }
}
