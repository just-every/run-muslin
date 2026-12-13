export class CaptureError extends Error {
  constructor(code) {
    super(code)
    this.code = code
  }
}

export function requireCapture(condition, code) {
  if (!condition) throw new CaptureError(code)
}

export function errorCode(error, fallback) {
  return error instanceof CaptureError ? error.code : fallback
}
