import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'auth:public';

export const ALLOW_PASSWORD_CHANGE = 'auth:allow-password-change';

/**
 * Keeps a route open to a user who must still change a temporary password. Every other route
 * answers 403 PASSWORD_CHANGE_REQUIRED for such a token.
 */
export const AllowPasswordChange = () => SetMetadata(ALLOW_PASSWORD_CHANGE, true);

/** Opens a route or a whole controller to callers without a session. All others are closed. */
export const Public = () => SetMetadata(IS_PUBLIC, true);
