import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertError, emptyService, seedSeries, seedVolunteers, t } from './helpers.mjs';

async function readyService() {
  const service = await emptyService();
  await seedSeries(service);
  await seedVolunteers(service);
  return service;
}

test('带课人必须可带课程、在报出时段内，且同一时段不被两个班占用', async () => {
  const service = await readyService();

  // V-B 只能带 sampler，不能接 ink-a
  await assertError('TEACHER_UNQUALIFIED', () =>
    service.acceptAssignment({ lesson: 'CL-1', teacher: 'V-B', source: '社区东' }),
  );

  const accepted = await service.acceptAssignment({
    lesson: 'CL-1',
    teacher: 'V-A',
    source: '社区东',
    reportedAt: t(7),
  });
  assert.equal(accepted.status, '接班');

  // 同一时段另一节次不能再占 V-A（不同 lesson、时间重叠）
  const clash = await service.createLesson({
    id: 'CL-X',
    track: 'ink-a',
    required: [],
    mode: '常规',
    capacity: 2,
    startsAt: t(9, 30),
    endsAt: t(10, 30),
  });
  await assertError('TEACHER_SLOT_TAKEN', () =>
    service.acceptAssignment({ lesson: clash.id, teacher: 'V-A', source: '社区西' }),
  );
});

test('临时被占用只调整未开课承诺，授课确认事实不可重改', async () => {
  const service = await readyService();
  const accepted = await service.acceptAssignment({
    lesson: 'CL-1',
    teacher: 'V-A',
    source: '社区东',
    reportedAt: t(7),
  });

  const leave = await service.reportLeave({ assignment: accepted.id, reportedAt: t(8, 50) });
  assert.equal(leave.status, '临时离开');

  // 开课后再报临时离开被拒
  await service.acceptAssignment({
    lesson: 'CL-2',
    teacher: 'V-A',
    source: '社区东',
    reportedAt: t(8),
  });
  const second = service.store.filter('assignment', (item) => item.lesson === 'CL-2')[0];
  await assertError('LESSON_ALREADY_OPEN', () =>
    service.reportLeave({ assignment: second.id, reportedAt: t(11, 5) }),
  );

  // 已授课确认不能撤回
  const confirmed = await service.confirmTeaching({
    lesson: 'CL-1',
    teacher: 'V-A',
    source: '社区东',
    fromAt: t(9),
    toAt: t(10),
  });
  await assertError('FACT_LOCKED', () =>
    service.reportLeave({ assignment: confirmed.id, reportedAt: t(10, 1) }),
  );
});

test('代课人无进阶资格可先确认授课，运营员把一段改成体验并需本人确认', async () => {
  const service = await readyService();

  // V-B 没有 ink-a 资格，授课确认仍可记录，qualified=false
  const confirmed = await service.confirmTeaching({
    lesson: 'CL-1',
    teacher: 'V-B',
    source: '社区西',
    fromAt: t(9),
    toAt: t(10),
  });
  assert.equal(confirmed.qualified, false);

  await service.submitEntry({ lesson: 'CL-1', person: 'ST-1', role: '在班', joinedAt: t(8) });
  const adjustment = await service.convertToTrial({
    lesson: 'CL-1',
    teacher: 'V-B',
    person: 'ST-1',
    operator: 'OP-1',
    confirmed: false,
  });
  assert.equal(adjustment.status, '待本人确认');
  // 未确认前在册角色保持不变
  assert.equal(
    service.store.find('entry', (item) => item.lesson === 'CL-1' && item.person === 'ST-1').role,
    '在班',
  );

  await service.confirmAdjustment(adjustment.id, t(9, 5));
  assert.equal(
    service.store.find('entry', (item) => item.lesson === 'CL-1' && item.person === 'ST-1').role,
    '体验',
  );

  // 有资格的讲师不需要转体验
  await assertError('TEACHER_QUALIFIED', () =>
    service.convertToTrial({
      lesson: 'CL-1',
      teacher: 'V-A',
      person: 'ST-1',
      operator: 'OP-1',
      confirmed: true,
    }),
  );
});

test('重排老师和内容时保留仍符合新安排的学员顺位，未开课承诺待重新确认', async () => {
  const service = await readyService();
  await service.store.insert('completion', {
    id: 'CP-9',
    lesson: 'CL-1',
    person: 'ST-1',
    status: '完成',
    makeupCredit: null,
  });
  await service.submitEntry({ lesson: 'CL-2', person: 'ST-1', role: '在班', joinedAt: t(8) });
  const promise = await service.acceptAssignment({
    lesson: 'CL-2',
    teacher: 'V-A',
    source: '社区东',
  });

  const result = await service.reassignLesson('CL-2', { source: '社区西' });
  const kept = result.changes.find((item) => item.person === 'ST-1');
  assert.equal(kept.outcome, '保留顺位');
  const releasedPromise = result.changes.find((item) => item.assignmentId === promise.id);
  assert.equal(releasedPromise.outcome, '承诺待重新确认');
  assert.equal(service.store.get('assignment', promise.id).seatState, 'released');
});

test('超出报出时段的接班被拒绝', async () => {
  const service = await readyService();
  await service.store.insert('volunteer', {
    id: 'V-C',
    classes: ['ink-a'],
    promisedIntervals: [['2026-12-10T12:00+08:00', '2026-12-10T14:00+08:00']],
  });
  await assertError('OUTSIDE_PROMISED_INTERVAL', () =>
    service.acceptAssignment({ lesson: 'CL-1', teacher: 'V-C', source: '社区东' }),
  );
});
