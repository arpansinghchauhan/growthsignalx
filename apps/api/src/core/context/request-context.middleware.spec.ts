import { EventEmitter } from 'node:events';
import { Logger } from '@nestjs/common';
import type { Request, Response } from 'express';
import { requestContext } from './request-context.middleware';

type FakeResponse = EventEmitter & { statusCode: number; writableFinished: boolean };

function run(end: (response: FakeResponse) => void) {
  const response = Object.assign(new EventEmitter(), { statusCode: 200, writableFinished: false });
  const request = { method: 'GET', originalUrl: '/api/v1/x?sig=secret' } as Request;
  requestContext()(request, response as unknown as Response, jest.fn());
  end(response);
}

describe('requestContext access log', () => {
  let log: jest.SpyInstance;
  beforeEach(() => (log = jest.spyOn(Logger.prototype, 'log').mockImplementation()));
  afterEach(() => jest.restoreAllMocks());

  it('logs one completed line, without the query string, when the response finishes', () => {
    run((response) => {
      response.writableFinished = true;
      response.emit('finish');
      response.emit('close');
    });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'request completed', path: '/api/v1/x' }),
    );
  });

  it('logs an aborted request when the client closes before the response ends', () => {
    run((response) => response.emit('close'));
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(expect.objectContaining({ message: 'request aborted' }));
  });
});
