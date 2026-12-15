import { ArgumentsHost, Logger } from '@nestjs/common';
import { AllExceptionsFilter } from './all-exceptions.filter';

function host() {
  const response = {
    headersSent: false,
    status: jest.fn().mockReturnThis(),
    json: jest.fn(),
    end: jest.fn(),
  };
  const args = { switchToHttp: () => ({ getResponse: () => response }) } as ArgumentsHost;
  return { response, args };
}

describe('AllExceptionsFilter logging', () => {
  let logged: jest.SpyInstance;
  beforeEach(() => (logged = jest.spyOn(Logger.prototype, 'error').mockImplementation()));
  afterEach(() => jest.restoreAllMocks());

  it('never logs the message or stack of a Prisma error (it can quote personal data)', () => {
    const error = Object.assign(new Error('Unique constraint failed on phone = 9876543210'), {
      name: 'PrismaClientKnownRequestError',
      code: 'P2002',
    });
    const { response, args } = host();
    new AllExceptionsFilter().catch(error, args);
    expect(response.status).toHaveBeenCalledWith(500);
    expect(logged).toHaveBeenCalledWith('PrismaClientKnownRequestError P2002', undefined);
    expect(JSON.stringify(logged.mock.calls)).not.toContain('9876543210');
  });

  it('also hides messages of pg driver errors, which carry the SQLSTATE code', () => {
    const error = Object.assign(new Error('Key (phone)=(9876543210) already exists'), {
      name: 'error',
      code: '23505',
    });
    new AllExceptionsFilter().catch(error, host().args);
    expect(JSON.stringify(logged.mock.calls)).not.toContain('9876543210');
  });

  it('still logs the message and stack of other unexpected errors', () => {
    const error = new Error('boom');
    new AllExceptionsFilter().catch(error, host().args);
    expect(logged).toHaveBeenCalledWith('boom', error.stack);
  });
});
