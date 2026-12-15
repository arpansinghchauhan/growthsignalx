import { RequestContextService } from '../../../core/context/request-context.service';
import { AuditLogRepository, NewAuditEntry } from '../repositories/audit-log.repository';
import { AuditService, sanitizeSnapshot } from '../services/audit.service';

describe('sanitizeSnapshot', () => {
  it('replaces credential-like keys at any depth and keeps the rest', () => {
    expect(
      sanitizeSnapshot({
        name: 'Asha',
        passwordHash: 'x',
        totpSecret: 's',
        nested: { refreshToken: 't', keep: 1, list: [{ password: 'p', ok: true }] },
      }),
    ).toEqual({
      name: 'Asha',
      passwordHash: '[redacted]',
      totpSecret: '[redacted]',
      nested: { refreshToken: '[redacted]', keep: 1, list: [{ password: '[redacted]', ok: true }] },
    });
  });

  it('keeps harmless fields that merely contain a credential word', () => {
    expect(sanitizeSnapshot({ totpEnabled: true, mustChangePassword: false })).toEqual({
      totpEnabled: true,
      mustChangePassword: false,
    });
  });

  it('makes dates, undefined and null JSON-safe', () => {
    expect(sanitizeSnapshot(new Date('2026-12-20T00:00:00Z'))).toBe('2026-12-20T00:00:00.000Z');
    expect(sanitizeSnapshot(undefined)).toBeNull();
    expect(sanitizeSnapshot(null)).toBeNull();
    expect(sanitizeSnapshot({ a: undefined, b: null })).toEqual({ b: null });
  });

  it('stops at a depth limit instead of recursing forever', () => {
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(JSON.stringify(sanitizeSnapshot(loop))).toContain('[redacted]');
  });
});

describe('AuditService', () => {
  const entries: NewAuditEntry[] = [];
  const logs = {
    create: async (entry: NewAuditEntry) => {
      entries.push(entry);
    },
  } as unknown as AuditLogRepository;
  const context = new RequestContextService();
  const service = new AuditService(logs, context);
  beforeEach(() => (entries.length = 0));

  it('records a system action with a null actor and the running request id', async () => {
    await context.run({ requestId: 'req-1' }, () =>
      service.record({
        actorId: null,
        action: 'collection.source.disable',
        entityType: 'Source',
        entityId: 's1',
        after: { enabled: false },
      }),
    );
    expect(entries).toEqual([
      {
        actorId: null,
        action: 'collection.source.disable',
        entityType: 'Source',
        entityId: 's1',
        before: null,
        after: { enabled: false },
        requestId: 'req-1',
        ip: null,
      },
    ]);
  });

  it('gives an entry written outside any request an id of its own', async () => {
    await service.record({ actorId: null, action: 'a.b.c', entityType: 'X', entityId: '1' });
    expect(entries[0].requestId).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('merges what a request captures, later calls adding to earlier ones', () => {
    context.run({}, () => {
      service.capture({ entityType: 'User', entityId: 'u1' });
      service.capture({ after: { a: 1 } });
      expect(context.get()?.audit).toEqual({ entityType: 'User', entityId: 'u1', after: { a: 1 } });
    });
  });

  it('ignores a capture made outside a request', () => {
    expect(() => service.capture({ entityId: 'x' })).not.toThrow();
  });
});
