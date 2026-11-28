import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { Store } from '../lib/domain/store.mjs';
import { createApp } from '../lib/server/app.mjs';
import { createService } from '../lib/server/service.mjs';
import { emptyService } from './helpers.mjs';

function startTestApp(service) {
  const app = createApp(service);
  return new Promise((resolve) => {
    const server = app.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({
        server,
        base: `http://127.0.0.1:${port}`,
      });
    });
  });
}

async function request(base, method, path, body) {
  const response = await fetch(base + path, {
    method,
    headers: body ? { 'content-type': 'application/json' } : undefined,
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = await response.json();
  return { status: response.status, payload };
}

test('HTTP 路由覆盖主要资源并把领域错误映射为状态码', async () => {
  const { server, base } = await startTestApp(await emptyService());
  after(() => server.close());

  const health = await request(base, 'GET', '/health');
  assert.equal(health.status, 200);

  const created = await request(base, 'POST', '/api/lessons', {
    track: 'ink-a',
    required: [],
    mode: '常规',
    capacity: 2,
    startsAt: '2026-12-10T09:00:00+08:00',
    endsAt: '2026-12-10T10:00:00+08:00',
  });
  assert.equal(created.status, 201);
  const lessonId = created.payload.data.id;
  assert.match(lessonId, /^CL-/);

  // 非法 JSON
  const badJson = await fetch(base + '/api/entries', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: '{not-json',
  });
  assert.equal(badJson.status, 400);

  // 领域冲突：引用不存在的节次
  const missing = await request(base, 'POST', '/api/entries', {
    lesson: 'CL-404',
    person: 'ST-1',
    role: '在班',
  });
  assert.equal(missing.status, 404);
  assert.equal(missing.payload.error.code, 'NOT_FOUND');

  const roster = await request(base, 'GET', `/api/lessons/${lessonId}/roster`);
  assert.equal(roster.status, 200);
  assert.equal(roster.payload.data.lesson.id, lessonId);

  const noRoute = await request(base, 'GET', '/api/nope');
  assert.equal(noRoute.status, 404);
});

test('基于来源 fixtures 启动：跨社区代课降级为体验、同时段抵课被拒、时长只算一次', async () => {
  const store = await Store.fromFixtures();
  const service = createService(store);
  const { server, base } = await startTestApp(service);
  after(() => server.close());

  // 来源事实：CL-7 是补 CL-5 的补课节次，V-A 接班后临时离开，V-B 在两个工坊共同开课
  const roster = await request(base, 'GET', '/api/lessons/CL-7/roster');
  assert.equal(roster.status, 200);
  assert.equal(roster.payload.data.lesson.canReplace[0], 'CL-5');

  // PF-3 更正 PF-1：实际内容 sampler-only，ST-7 只能记体验，不能补 CL-5
  const evaluation = await request(base, 'POST', '/api/completions/evaluate', {
    lesson: 'CL-7',
    person: 'ST-7',
    evaluatedAt: '2026-12-05T12:20:00+08:00',
  });
  assert.equal(evaluation.status, 201);
  assert.equal(evaluation.payload.data.status, '体验');
  assert.equal(evaluation.payload.data.makeupCredit, null);
  assert.equal(evaluation.payload.data.lateCorrection, true);

  // ST-7 同名记录中“实际到课”不会单独算正式完成
  const student = await request(base, 'GET', '/api/students/ST-7');
  assert.equal(student.status, 200);
  assert.deepEqual(student.payload.data.completedLessons, []);
  assert.ok(student.payload.data.history.some((item) => item.role === '实际到课'));

  // 两个工坊共同开课：V-B 两条授课确认合并为一次 20 分钟
  const volunteer = await request(base, 'GET', '/api/volunteers/VO-11');
  assert.equal(volunteer.payload.data.taught.length, 2);
  assert.equal(volunteer.payload.data.serviceMinutes, 20);

  // CR-11 申请用 AS-9 抵同一时段的 CL-8 -> 冲突拒绝
  const credit = await request(base, 'POST', '/api/credits', {
    assignment: 'AS-9',
    volunteer: 'VO-11',
    lesson: 'CL-8',
    requestedAt: '2026-12-05T11:16:00+08:00',
  });
  assert.equal(credit.status, 409);
  assert.equal(credit.payload.error.code, 'CREDIT_OVERLAP');

  // 社区视角能看出资格与未确认阻碍
  const community = await request(base, 'GET', '/api/community/lessons/CL-7');
  assert.equal(community.status, 200);
  assert.ok(community.payload.data.blockers.length > 0);
});
