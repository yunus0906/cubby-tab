import type { ErrorCode } from '../types/protocol';

export class CodedError extends Error {
  readonly code: ErrorCode;

  constructor(code: ErrorCode, message: string) {
    super(message);
    this.name = 'CodedError';
    this.code = code;
  }
}

export function isCodedError(error: unknown): error is CodedError {
  return error instanceof CodedError;
}
