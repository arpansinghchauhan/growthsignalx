import { SetMetadata } from '@nestjs/common';
import type { Role } from './auth-user';

export const MIN_ROLE = 'auth:minRole';

/** The lowest role that may call the route. Without it, any signed-in user (viewer) may. */
export const Roles = (minimum: Role) => SetMetadata(MIN_ROLE, minimum);
