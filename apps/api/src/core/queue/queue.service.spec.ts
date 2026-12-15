import { Logger } from '@nestjs/common';
import { QueueClient, QueueService } from './queue.service';

function fakeClient() {
  const listeners: ((error: Error) => void)[] = [];
  return {
    start: jest.fn(async () => {}),
    getQueues: jest.fn(async () => [] as unknown[]),
    stop: jest.fn(async () => {}),
    on: jest.fn((_event: 'error', listener: (error: Error) => void) => listeners.push(listener)),
    emit: (error: Error) => listeners.forEach((listener) => listener(error)),
  };
}

describe('QueueService', () => {
  it('starts the queue on module init and stops it on shutdown', async () => {
    const client = fakeClient();
    const queue = new QueueService(async () => client as unknown as QueueClient);
    await queue.onModuleInit();
    expect(client.start).toHaveBeenCalled();
    await queue.onApplicationShutdown();
    expect(client.stop).toHaveBeenCalled();
  });

  it('logs queue errors instead of crashing the process', async () => {
    const client = fakeClient();
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    await new QueueService(async () => client as unknown as QueueClient).onModuleInit();
    client.emit(new Error('connection lost'));
    expect(log).toHaveBeenCalledWith(expect.stringContaining('connection lost'));
    log.mockRestore();
  });

  it('shutting down before start does nothing', async () => {
    const queue = new QueueService(async () => fakeClient() as unknown as QueueClient);
    await expect(queue.onApplicationShutdown()).resolves.toBeUndefined();
  });
});

describe('QueueService.ping', () => {
  const healthy = fakeClient;

  it('a lazy queue connects on the first ping, not at module init', async () => {
    const client = healthy();
    const queue = new QueueService(async () => client as unknown as QueueClient, { lazy: true });
    await queue.onModuleInit();
    expect(client.start).not.toHaveBeenCalled();
    expect(await queue.ping()).toBe(true);
    expect(await queue.ping()).toBe(true);
    expect(client.start).toHaveBeenCalledTimes(1);
  });

  it('reports false when the queue cannot start, releases it and tries again next time', async () => {
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const broken = healthy();
    broken.start.mockRejectedValue(new Error('refused'));
    const create = jest.fn(async () => broken as unknown as QueueClient);
    const queue = new QueueService(create, { lazy: true });
    expect(await queue.ping()).toBe(false);
    expect(broken.stop).toHaveBeenCalled();
    expect(await queue.ping()).toBe(false);
    expect(create).toHaveBeenCalledTimes(2);
    log.mockRestore();
  });

  it('reports false when the query fails', async () => {
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    const client = healthy();
    client.getQueues.mockRejectedValue(new Error('gone'));
    expect(await new QueueService(async () => client as unknown as QueueClient).ping()).toBe(false);
    log.mockRestore();
  });
});
