// The refusal an API call carries: the HTTP status, the sentence, and the reason a program reads.

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
    /** A live camera command's fault, where the route names one: a screen draws it itself. */
    readonly fault?: string,
    /** The refusal's stable code, where the route has one: a screen branches on it, not the sentence. */
    readonly code?: string,
  ) {
    super(message);
  }
}
