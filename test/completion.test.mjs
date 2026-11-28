import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertError, emptyService, seedSeries, seedVolunteers, t } from './helpers.mjs';

async function readyService() {
  const service = await emptyService();
  await seedSeries(service);
  await seedVolunteers(service);
  return service;
}

test('完成必须同时具备学员签到、确认教学内容与实际授课人签认', async () => {
  const service = await readyService();
  await service.submitEntry({ lesson: 'CL-1', person: 'ST-1', role: '在班', joinedAt: t(8) });
  await service.confirmTeaching({
    lesson: 'CL-1',
    teacher: 'V-A',
    source: '社区东',
    fromAt: t(9),
    toAt: t(10),
  });

  // 没有任何签认 -> 未完成
  const none = await service.evaluate('CL-1', 'ST-1');
  assert.equal(none.status, '未完成');
  assert.match(none.reasons.join('；'), /签认/);

  // 讲师尚未授课确认时签认被拒
  await service.submitEntry({ lesson: 'CL-2', person: 'ST-2', role: '候补' });
  await assertError('UNCONFIRMED_TEACHING', () =>
    service.recordProof({
      lesson: 'CL-2',
      person: 'ST-2',
      actors: ['ST-2', 'V-A'],
      substitution: null,
      recordedAt: t(11, 30),
    }),
  );

  const proof = await service.recordProof({
    lesson: 'CL-1',
    person: 'ST-1',
    actors: ['ST-1', 'V-A'],
    substitution: null,
    recordedAt: t(10, 5),
  });
  const done = await service.evaluate('CL-1', 'ST-1');
  assert.equal(done.status, '完成');
  assert.equal(done.proofId, proof.id);
  assert.equal(done.teacherQualified, true);
  assert.equal(done.contentQualified, true);
});

test('签到、旁听与体验不会因同名同教室被记为正式完成', async () => {
  const service = await readyService();
  await service.confirmTeaching({
    lesson: 'CT-1',
    teacher: 'V-B',
    source: '社区西',
    fromAt: t(10),
    toAt: t(10, 45),
  });
  await service.submitEntry({ lesson: 'CT-1', person: 'ST-8', role: '旁听' });
  await service.recordProof({
    lesson: 'CT-1',
    person: 'ST-8',
    actors: ['ST-8', 'V-B'],
    substitution: null,
    recordedAt: t(10, 50),
  });
  const observer = await service.evaluate('CT-1', 'ST-8');
  assert.equal(observer.status, '体验');
  assert.equal(observer.attended, true);

  // 只有“实际到课”而无签认，同样不能记完成
  await service.submitEntry({ lesson: 'CL-1', person: 'ST-9', role: '实际到课', joinedAt: t(9, 10) });
  const checkInOnly = await service.evaluate('CL-1', 'ST-9');
  assert.equal(checkInOnly.status, '未完成');
});

test('补课三证齐全且内容合规时，把有效证明记到被补节次', async () => {
  const service = await readyService();
  await service.confirmTeaching({
    lesson: 'CM-1',
    teacher: 'V-A',
    source: '社区西',
    fromAt: t(10),
    toAt: t(10, 45),
  });
  await service.submitEntry({ lesson: 'CL-1', person: 'ST-3', role: '在班', joinedAt: t(8) });
  await service.submitEntry({ lesson: 'CM-1', person: 'ST-3', role: '补课', joinedAt: t(8, 5) });
  await service.recordProof({
    lesson: 'CM-1',
    person: 'ST-3',
    actors: ['ST-3', 'V-A'],
    substitution: 'ink-a-makeup-1',
    recordedAt: t(10, 50),
  });
  const makeup = await service.evaluate('CM-1', 'ST-3');
  assert.equal(makeup.status, '补课有效');
  assert.equal(makeup.makeupCredit, 'CL-1');

  // 被补节次现在算完成，可满足 CL-2 先修
  const view = await service.student('ST-3');
  assert.deepEqual(view.completedLessons, ['CL-1']);
});

test('代课内容降为 sampler 时只算体验，剩余部分不能冒充补课', async () => {
  const service = await readyService();
  await service.confirmTeaching({
    lesson: 'CM-1',
    teacher: 'V-B',
    source: '社区西',
    fromAt: t(10),
    toAt: t(10, 45),
  });
  await service.submitEntry({ lesson: 'CL-1', person: 'ST-3', role: '在班', joinedAt: t(8) });
  await service.submitEntry({ lesson: 'CM-1', person: 'ST-3', role: '补课', joinedAt: t(8, 5) });
  await service.recordProof({
    lesson: 'CM-1',
    person: 'ST-3',
    actors: ['ST-3', 'V-B'],
    substitution: 'sampler-only',
    recordedAt: t(10, 50),
  });
  const result = await service.evaluate('CM-1', 'ST-3');
  assert.equal(result.status, '体验');
  assert.equal(result.makeupCredit, null);
  assert.match(result.reasons.join('；'), /sampler/);
});

test('两个工坊共同开课，同次实到两边可见，志愿者时长只统计一次', async () => {
  const service = await readyService();
  await service.confirmTeaching({
    lesson: 'CM-1',
    teacher: 'V-A',
    source: '社区东',
    fromAt: t(10),
    toAt: t(10, 45),
  });
  await service.confirmTeaching({
    lesson: 'CM-1',
    teacher: 'V-A',
    source: '社区西',
    fromAt: t(10),
    toAt: t(10, 45),
  });
  const hours = await service.volunteer('V-A');
  assert.equal(hours.taught.length, 2);
  assert.equal(hours.serviceMinutes, 45);
});

test('服务抵课凭据只能用于之后的培训，同时段授课不能抵自己到课', async () => {
  const service = await readyService();
  const confirmation = await service.confirmTeaching({
    lesson: 'CM-1',
    teacher: 'V-A',
    source: '社区西',
    fromAt: t(10),
    toAt: t(10, 45),
  });

  // 与 CM-1 授课区间重叠的另一节次 -> 不能用同时段凭据抵自己到课
  const parallel = await service.createLesson({
    id: 'CL-P',
    track: 'ink-a',
    required: [],
    mode: '常规',
    capacity: 2,
    startsAt: t(10, 15),
    endsAt: t(10, 40),
  });
  await assertError('CREDIT_OVERLAP', () =>
    service.applyCredit({
      assignment: confirmation.id,
      volunteer: 'V-A',
      lesson: parallel.id,
      requestedAt: t(11),
    }),
  );

  // 只能抵之后的节次（CL-1 早于凭据）
  await assertError('CREDIT_NOT_AFTER', () =>
    service.applyCredit({
      assignment: confirmation.id,
      volunteer: 'V-A',
      lesson: 'CL-1',
      requestedAt: t(11),
    }),
  );

  const later = await service.createLesson({
    id: 'CL-3',
    track: 'ink-a',
    required: [],
    mode: '常规',
    capacity: 2,
    startsAt: t(14),
    endsAt: t(15),
  });
  const application = await service.applyCredit({
    assignment: confirmation.id,
    volunteer: 'V-A',
    lesson: later.id,
    requestedAt: t(11),
  });
  assert.equal(application.status, '待确认');

  // 凭据不能重复使用
  await assertError('CREDIT_REUSED', () =>
    service.applyCredit({
      assignment: confirmation.id,
      volunteer: 'V-A',
      lesson: later.id,
      requestedAt: t(11, 1),
    }),
  );
});

test('迟到更正与下一节开课相遇：保留实际到课，标记需补练习/纠正凭据，旧签认失效', async () => {
  const service = await readyService();
  await service.confirmTeaching({
    lesson: 'CM-1',
    teacher: 'V-A',
    source: '社区西',
    fromAt: t(10),
    toAt: t(10, 45),
  });
  await service.submitEntry({ lesson: 'CL-1', person: 'ST-3', role: '在班', joinedAt: t(8) });
  await service.submitEntry({ lesson: 'CM-1', person: 'ST-3', role: '补课', joinedAt: t(8, 5) });
  const first = await service.recordProof({
    lesson: 'CM-1',
    person: 'ST-3',
    actors: ['ST-3', 'V-A'],
    substitution: 'ink-a-makeup-1',
    recordedAt: t(10, 50),
  });

  // 更正在下一节 CL-2 已开课（11:00）之后到达
  const revision = await service.recordProof({
    lesson: 'CM-1',
    person: 'ST-3',
    actors: ['ST-3', 'V-A'],
    substitution: 'sampler-only',
    revises: first.id,
    recordedAt: t(12, 15),
  });
  assert.equal(revision.revises, first.id);

  const result = await service.evaluate('CM-1', 'ST-3', t(12, 20));
  assert.equal(result.attended, true);
  assert.equal(result.status, '体验');
  assert.equal(result.lateCorrection, true);
  assert.equal(result.needsPractice, true);
  assert.equal(result.proofId, revision.id);
});

test('更正签认必须指向同一节次同一学员的旧签认', async () => {
  const service = await readyService();
  await service.confirmTeaching({
    lesson: 'CL-1',
    teacher: 'V-A',
    source: '社区东',
    fromAt: t(9),
    toAt: t(10),
  });
  await service.submitEntry({ lesson: 'CL-1', person: 'ST-1', role: '在班', joinedAt: t(8) });
  await assertError('NOT_FOUND', () =>
    service.recordProof({
      lesson: 'CL-1',
      person: 'ST-1',
      actors: ['ST-1', 'V-A'],
      substitution: null,
      revises: 'PF-NOPE',
      recordedAt: t(10, 5),
    }),
  );
});
