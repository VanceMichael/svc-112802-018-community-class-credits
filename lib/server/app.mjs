import { createServer } from 'node:http';
import { DomainError } from '../domain/errors.mjs';
import { createService } from './service.mjs';

const JSON_TYPES = new Set(['POST', 'PUT', 'PATCH']);

async function readBody(request) {
  const chunks = [];
  for await (const chunk of request) {
    chunks.push(chunk);
  }
  if (chunks.length === 0) {
    return {};
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new DomainError('BAD_JSON', '请求体必须是合法 JSON', { httpStatus: 400 });
  }
}

function sendJson(response, status, payload) {
  response.writeHead(status, { 'content-type': 'application/json; charset=utf-8' });
  response.end(JSON.stringify(payload, null, 2));
}

/**
 * 路由表：[method, pattern, handler]。pattern 的 :name 段进入 params。
 */
export function createApp(service) {
  const routes = [
    ['POST', /^\/api\/lessons$/, (body) => service.createLesson(body)],
    ['GET', /^\/api\/lessons\/([^/]+)\/roster$/, (body, params) => service.roster(params[0])],
    ['POST', /^\/api\/lessons\/([^/]+)\/resolve$/, (body, params) =>
      service.resolveLesson(params[0])],
    ['PATCH', /^\/api\/lessons\/([^/]+)$/, (body, params) =>
      service.reassignLesson(params[0], body)],
    ['POST', /^\/api\/entries$/, (body) => service.submitEntry(body)],

    ['POST', /^\/api\/assignments$/, (body) => service.acceptAssignment(body)],
    ['POST', /^\/api\/assignments\/([^/]+)\/leave$/, (body, params) =>
      service.reportLeave({ ...body, assignment: params[0] })],
    ['POST', /^\/api\/teaching-confirmations$/, (body) => service.confirmTeaching(body)],
    ['POST', /^\/api\/adjustments$/, (body) => service.convertToTrial(body)],
    ['POST', /^\/api\/adjustments\/([^/]+)\/confirm$/, (body, params) =>
      service.confirmAdjustment(params[0], body.confirmedAt)],

    ['POST', /^\/api\/proofs$/, (body) => service.recordProof(body)],
    ['POST', /^\/api\/completions\/evaluate$/, (body) =>
      service.evaluate(body.lesson, body.person, body.evaluatedAt)],
    ['POST', /^\/api\/credits$/, (body) => service.applyCredit(body)],
    ['POST', /^\/api\/credits\/([^/]+)\/confirm$/, (body, params) =>
      service.confirmCredit(params[0])],

    ['GET', /^\/api\/students\/([^/]+)$/, (body, params) => service.student(params[0])],
    ['GET', /^\/api\/volunteers\/([^/]+)$/, (body, params) => service.volunteer(params[0])],
    ['GET', /^\/api\/community\/lessons\/([^/]+)$/, (body, params) =>
      service.community(params[0])],
  ];

  return createServer(async (request, response) => {
    const url = new URL(request.url, 'http://localhost');
    try {
      if (request.method === 'GET' && url.pathname === '/health') {
        sendJson(response, 200, { ok: true });
        return;
      }
      const body = JSON_TYPES.has(request.method) ? await readBody(request) : {};
      for (const [method, pattern, handler] of routes) {
        if (method !== request.method) {
          continue;
        }
        const match = url.pathname.match(pattern);
        if (!match) {
          continue;
        }
        const result = await handler(body, match.slice(1));
        sendJson(response, method === 'POST' ? 201 : 200, { data: result });
        return;
      }
      sendJson(response, 404, { error: { code: 'NO_ROUTE', message: `没有此路由：${request.method} ${url.pathname}` } });
    } catch (error) {
      if (error instanceof DomainError) {
        sendJson(response, error.httpStatus, { error: { code: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) } });
        return;
      }
      sendJson(response, 500, { error: { code: 'INTERNAL', message: error.message } });
    }
  });
}
