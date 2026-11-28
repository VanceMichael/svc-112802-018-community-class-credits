import assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptyService, seedSeries, seedVolunteers, t } from './helpers.mjs';

async function readyService() {
  const service = await emptyService();
  await seedSeries(service);
  await seedVolunteers(service);
  return service;
}

test('学员可查学习历史、可继续进度与候补原因，跨社区记录连续核对', async () => {
  const service = await readyService();
  // 社区东的在班记录与社区西的补课记录都挂在同一稳定代号 ST-3 下
  await service.submitEntry({ lesson: 'CL-1', person: 'ST-3', role: '在班', joinedAt: t(7, 50) });
  await service.submitEntry({ lesson: 'CM-1', person: 'ST-3', role: '补课', joinedAt: t(8), source: '社区西' });
  await service.submitEntry({ lesson: 'CL-2', person: 'ST-3', role: '候补', joinedAt: t(8, 30) });

  const view = await service.student('ST-3');
  assert.equal(view.person, 'ST-3');
  const wait = view.history.find((item) => item.lesson === 'CL-2');
  assert.equal(wait.role, '候补');
  const open = view.openProgress.find((item) => item.lesson === 'CL-2');
  assert.match(open.reason, /轮候/);
  assert.ok(view.history.some((item) => item.lesson === 'CM-1' && item.mode === '补课'));
});

test('志愿者可查承诺、已授与可用服务凭据', async () => {
  const service = await readyService();
  await service.acceptAssignment({ lesson: 'CL-2', teacher: 'V-A', source: '社区东' });
  const confirmation = await service.confirmTeaching({
    lesson: 'CL-1',
    teacher: 'V-A',
    source: '社区东',
    fromAt: t(9),
    toAt: t(10),
  });

  const view = await service.volunteer('V-A');
  assert.deepEqual(view.classes, ['ink-a', 'sampler']);
  assert.ok(view.assignments.some((item) => item.status === '接班'));
  assert.equal(view.taught.length, 1);
  assert.deepEqual(view.availableVouchers, [confirmation.id]);
  assert.equal(view.serviceMinutes, 60);
});

test('社区能区分讲师、资格与未确认记录三类开课阻碍', async () => {
  const service = await readyService();
  await service.submitEntry({ lesson: 'CL-1', person: 'ST-1', role: '在班', joinedAt: t(8) });

  // 无任何带课安排：讲师阻碍
  const noTeacher = await service.community('CL-1');
  assert.ok(noTeacher.blockers.some((item) => item.type === '讲师'));
  assert.equal(noTeacher.canOpen, false);

  // 只有接班承诺：未确认记录阻碍
  await service.acceptAssignment({ lesson: 'CL-1', teacher: 'V-A', source: '社区东' });
  const promised = await service.community('CL-1');
  assert.ok(promised.blockers.some((item) => item.type === '未确认记录'));
  assert.equal(promised.canOpen, true);

  // 无资格讲师授课确认：资格阻碍
  await service.confirmTeaching({
    lesson: 'CL-1',
    teacher: 'V-B',
    source: '社区西',
    fromAt: t(9),
    toAt: t(10),
  });
  const unqualified = await service.community('CL-1');
  assert.ok(unqualified.blockers.some((item) => item.type === '资格'));
});
