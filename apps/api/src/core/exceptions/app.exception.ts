/** An expected failure with a stable machine code (docs/API_SPEC.md). */
export class AppException extends Error {
  constructor(
    readonly code: string,
    message: string,
    readonly status: number,
    readonly details: object = {},
  ) {
    super(message);
    this.name = 'AppException';
  }
}
