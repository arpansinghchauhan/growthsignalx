import { SetMetadata } from '@nestjs/common';

export const AUDIT_META = 'audit:meta';

export interface AuditMeta {
  /** e.g. `identity.user.update`: `<module>.<entity>.<verb>`. */
  action: string;
  entityType: string;
}

/**
 * Names the audit entry for a mutation under `/admin/*`. Without it the interceptor still writes
 * one, named after the controller and handler, so no admin mutation goes unrecorded.
 */
export const Audited = (action: string, entityType: string) =>
  SetMetadata(AUDIT_META, { action, entityType } satisfies AuditMeta);
