import { CallHandler, ExecutionContext, Injectable, Logger, NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Observable, mergeMap } from 'rxjs';
import type { AuthedRequest } from '../../../core/auth/current-user.decorator';
import { RequestContextService } from '../../../core/context/request-context.service';
import { AUDIT_META, AuditMeta } from '../decorators/audit.decorator';
import { AuditService } from '../services/audit.service';

const MUTATIONS = new Set(['POST', 'PATCH', 'PUT', 'DELETE']);
/** A declared route `/api/v1/admin/...`: the version prefix is whatever `configureApp` sets. */
const ADMIN_PATH = /^\/api\/v\d+\/admin(?:\/|$)/;

/**
 * Writes exactly one AuditLog row for every successful POST/PATCH/PUT/DELETE under `/admin/*`
 * (Feature002 §6). A request that fails changed nothing, so it leaves no row.
 */
@Injectable()
export class AuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AuditInterceptor.name);
  private readonly context = new RequestContextService();

  constructor(
    private readonly reflector: Reflector,
    private readonly audit: AuditService,
  ) {}

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    if (context.getType() !== 'http') return next.handle();
    const request = context.switchToHttp().getRequest<AuthedRequest>();
    // The declared route, not the URL: Express matches routes case-insensitively, so `/API/V1/Admin/...`
    // reaches an admin handler too. The pattern is spelled as in the controller.
    const route = typeof request.route?.path === 'string' ? request.route.path : '';
    if (!MUTATIONS.has(request.method) || !ADMIN_PATH.test(route)) return next.handle();

    return next.handle().pipe(
      mergeMap(async (value: unknown) => {
        await this.write(context, request);
        return value;
      }),
    );
  }

  private async write(context: ExecutionContext, request: AuthedRequest): Promise<void> {
    const meta = this.reflector.get<AuditMeta | undefined>(AUDIT_META, context.getHandler());
    const captured = this.context.get()?.audit ?? {};
    const handler = context.getHandler().name;
    const controller = context
      .getClass()
      .name.replace(/Controller$/, '')
      .toLowerCase();
    const params = request.params as Record<string, string | undefined>;
    const entityType = captured.entityType ?? meta?.entityType ?? controller;
    const entityId = captured.entityId ?? params.id ?? '';
    if (entityId === '') {
      // A create whose service did not call `capture({ entityId })`: the row is still written, but flag it.
      this.logger.warn({
        message: 'Audit entry has no entity id',
        event: 'audit.entity_id_missing',
        action: meta?.action ?? handler,
        entityType,
      });
    }
    try {
      await this.audit.record({
        actorId: request.user?.id ?? null,
        action: meta?.action ?? `admin.${controller}.${handler}`,
        entityType,
        entityId,
        before: captured.before,
        after: captured.after,
        ip: request.ip ?? null,
      });
    } catch (error) {
      // The change is already made; failing the request would invite a retry that repeats it.
      // The change is not rolled back, so the log has a gap: this is the alert to act on.
      this.logger.error({
        message: 'Audit entry could not be written',
        event: 'audit.write_failed',
        severity: 'alert',
        requestId: this.context.get()?.requestId,
        action: meta?.action ?? handler,
        entityType,
        entityId,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
}
