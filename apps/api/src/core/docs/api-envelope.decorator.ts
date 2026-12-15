import { applyDecorators, Type } from '@nestjs/common';
import { ApiExtraModels, ApiResponse, getSchemaPath } from '@nestjs/swagger';

/** Documents a response as it is sent: the DTO inside the envelope (docs/API_SPEC.md). */
export function ApiEnvelope(data: Type, { status = 200, description = '', isArray = false } = {}) {
  return applyDecorators(
    ApiExtraModels(data),
    ApiResponse({
      status,
      description,
      schema: {
        type: 'object',
        required: ['success', 'message', 'data', 'meta'],
        properties: {
          success: { type: 'boolean' },
          message: { type: 'string' },
          data: isArray
            ? { type: 'array', items: { $ref: getSchemaPath(data) } }
            : { $ref: getSchemaPath(data) },
          meta: {
            type: 'object',
            properties: { requestId: { type: 'string' }, traceId: { type: 'string' } },
          },
        },
      },
    }),
  );
}
