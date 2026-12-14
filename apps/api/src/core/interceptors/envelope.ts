import { RequestContextService } from '../context/request-context.service';

export function responseMeta(): { requestId?: string; traceId?: string } {
  const current = new RequestContextService().get();
  return { requestId: current?.requestId, traceId: current?.traceId };
}
