/** Calls to the API from the admin pages. Same origin: Next rewrites /api to the API on ADMIN_HOST. */
export interface AdminUser {
  id: string;
  email: string;
  name: string;
  role: 'admin' | 'editor' | 'viewer';
  totpEnabled: boolean;
  isActive: boolean;
  mustChangePassword: boolean;
  lastLoginAt: string | null;
  createdAt: string;
}

export interface LoginResult {
  accessToken: string;
  expiresIn: number;
  user: AdminUser;
}

/** `code` is the API error code, or NETWORK / UNKNOWN when there is none. */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly status: number,
  ) {
    super(code);
  }
}

interface Envelope<T> {
  success: boolean;
  data: T;
  error?: { code?: string };
}

export async function callApi<T>(path: string, init: RequestInit = {}, token?: string): Promise<T> {
  const headers = new Headers(init.headers);
  // A FormData body sets its own multipart content type, with the boundary.
  if (typeof init.body === 'string') headers.set('content-type', 'application/json');
  if (token) headers.set('authorization', `Bearer ${token}`);
  let response: Response;
  try {
    response = await fetch(`/api/v1${path}`, { ...init, headers, credentials: 'same-origin' });
  } catch {
    throw new ApiError('NETWORK', 0);
  }
  let body: Envelope<T> | null = null;
  try {
    body = (await response.json()) as Envelope<T>;
  } catch {
    // not JSON: handled below
  }
  if (!response.ok || !body?.success) {
    throw new ApiError(body?.error?.code ?? 'UNKNOWN', response.status);
  }
  return body.data;
}

const post = (body?: unknown): RequestInit => ({
  method: 'POST',
  body: body === undefined ? undefined : JSON.stringify(body),
});

export const login = (email: string, password: string, totpCode?: string) =>
  callApi<LoginResult>('/auth/login', post({ email, password, ...(totpCode ? { totpCode } : {}) }));

/** Rotates the refresh cookie: never call it twice at once (see AuthProvider). */
export const refreshSession = () => callApi<LoginResult>('/auth/refresh', post());

export const logout = (token: string) => callApi<null>('/auth/logout', post(), token);

export const changePassword = (token: string, currentPassword: string, newPassword: string) =>
  callApi<null>('/auth/password', post({ currentPassword, newPassword }), token);

export const fetchMe = (token: string) => callApi<AdminUser>('/auth/me', {}, token);

export interface AdminSource {
  key: string;
  name: string;
  cityId: string | null;
  tier: string;
  priority: string;
  method: string;
  status: 'active' | 'paused' | 'unavailable';
  consecutiveFailures: number;
  lastSuccessAt: string | null;
  lastNewItemAt: string | null;
  notes: string | null;
}

export interface AdminPage<T> {
  items: T[];
  total: number;
  page: number;
  limit: number;
}

export interface RunSourceResult {
  key: string;
  queued: boolean;
}

export interface ReviewLock {
  name: string;
  until: string;
  mine: boolean;
}

export interface ReviewQueueItem {
  id: string;
  contentType: string;
  titleHi: string;
  urgencyLane: 'fast' | 'normal' | 'deep';
  attentionScore: number;
  sourceName: string | null;
  createdAt: string;
  lock: ReviewLock | null;
}

export interface ReviewEvidence {
  documentId: string;
  pageNumber: number;
  quote: string;
  /** Fractions of the page (0 to 1), when the extraction recorded a position. */
  bbox: { x: number; y: number; width: number; height: number } | null;
  extractedBy: 'model' | 'editor';
  verified: boolean;
}

export interface ReviewField {
  name: string;
  kind: 'text' | 'date' | 'amount' | 'url' | 'list' | 'json';
  value: unknown;
  evidence: ReviewEvidence | null;
}

export interface ReviewRecord {
  id: string;
  contentType: string;
  /** Sent back with every change, so a stale screen cannot write. */
  revision: string;
  version: number;
  piiChecked: boolean;
  lock: ReviewLock | null;
  fields: ReviewField[];
  documents: {
    id: string;
    title: string | null;
    sourceName: string;
    pages: { pageNumber: number; url: string }[];
  }[];
}

export interface GateRule {
  rule: number;
  key: string;
  passed: boolean;
  details: Record<string, unknown>;
}

export interface EditionCopy {
  fits: boolean;
  fitReason: string | null;
  title: string | null;
  summary: string | null;
  whyItMatters: string | null;
  whatToDo: string | null;
  language: string;
  status: 'draft' | 'approved' | 'published' | 'withdrawn';
  version: number;
}

export interface EditionColumn {
  editionId: string;
  slug: string;
  name: string;
  editionStatus: 'live' | 'planned';
  language: string;
  bannedWords: string[];
  copy: EditionCopy | null;
  gate: { passed: boolean; rules: GateRule[] };
}

export interface EditionCopies {
  recordId: string;
  version: number;
  revision: string;
  editions: EditionColumn[];
}
