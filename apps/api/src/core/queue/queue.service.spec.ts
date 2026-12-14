import { Logger } from '@nestjs/common';
import { QueueClient, QueueService } from './queue.service';

function fakeClient() {
  const listeners: ((error: Error) => void)[] = [];
  return {
    start: jest.fn(async () => {}),
    stop: jest.fn(async () => {}),
    on: jest.fn((_event: 'error', listener: (error: Error) => void) => listeners.push(listener)),
    emit: (error: Error) => listeners.forEach((listener) => listener(error)),
  };
}

describe('QueueService', () => {
  it('starts the queue on module init and stops it on shutdown', async () => {
    const client = fakeClient();
    const queue = new QueueService(async () => client as QueueClient);
    await queue.onModuleInit();
    expect(client.start).toHaveBeenCalled();
    await queue.onApplicationShutdown();
    expect(client.stop).toHaveBeenCalled();
  });

  it('logs queue errors instead of crashing the process', async () => {
    const client = fakeClient();
    const log = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {});
    await new QueueService(async () => client as QueueClient).onModuleInit();
    client.emit(new Error('connection lost'));
    expect(log).toHaveBeenCalledWith(expect.stringContaining('connection lost'));
    log.mockRestore();
  });

  it('shutting down before start does nothing', async () => {
    const queue = new QueueService(async () => fakeClient() as QueueClient);
    await expect(queue.onApplicationShutdown()).resolves.toBeUndefined();
  });
});
