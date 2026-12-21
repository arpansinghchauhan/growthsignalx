export const ROLES = ['admin', 'editor', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

/** Higher number, more rights: admin > editor > viewer. */
const RANK: Record<Role, number> = { viewer: 1, editor: 2, admin: 3 };

export function roleAtLeast(role: Role, minimum: Role): boolean {
  return RANK[role] >= RANK[minimum];
}

/** Who is calling, as proven by a valid access token. */
export interface AuthUser {
  id: string;
  role: Role;
  sessionId: string;
  /** True until the user has replaced a temporary password (see AuthGuard). */
  mustChangePassword?: boolean;
}

export const TOKEN_VERIFIER = Symbol('TOKEN_VERIFIER');

/** Turns a bearer token into the caller, or null. Provided by the identity module. */
export interface TokenVerifier {
  verify(token: string): AuthUser | null;
}
