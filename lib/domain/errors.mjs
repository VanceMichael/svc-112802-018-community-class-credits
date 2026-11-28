/**
 * 业务规则错误。code 供调用方分支处理，httpStatus 供 HTTP 层映射。
 */
export class DomainError extends Error {
  constructor(code, message, { httpStatus = 409, details } = {}) {
    super(message);
    this.name = 'DomainError';
    this.code = code;
    this.httpStatus = httpStatus;
    if (details !== undefined) {
      this.details = details;
    }
  }
}

export function notFound(kind, id) {
  return new DomainError('NOT_FOUND', `没有找到${kind}：${id}`, { httpStatus: 404 });
}

export function badRequest(message, details) {
  return new DomainError('BAD_REQUEST', message, { httpStatus: 400, details });
}
