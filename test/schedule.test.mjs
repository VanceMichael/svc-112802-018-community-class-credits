import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assertError, emptyService, seedSeries, t } from './helpers.mjs';

test('同一时段只能确认一次正式占位，旁听不占名额也不冲突', async () => {
  const service = await emptyService();
  const { cl1, ct1 } = await seedSeries(service);

  await service.submitEntry({ lesson: cl1.id, person: 'ST-1', role: '在班', joinedAt: t(8) });
  // 与 cl1（09:00-10:00）真正重叠的时段，候补也属于需确认的正式占位
  const overlapping = await service.createLesson({
    id: 'CL-T',
    track: 'ink-b',
    required: [],
    mode: '常规',
    capacity: 2,
    startsAt: t(9, 30),
    endsAt: t(10, 30),
  });
  await assertError('SLOT_TAKEN', () =>
    service.submitEntry({ lesson: overlapping.id, person: 'ST-1', role: '候补', joinedAt: t(8, 1) }),
  );
  // 旁听同一时段允许，且不占正式名额
  const observer = await service.submitEntry({
    lesson: ct1.id,
    person: 'ST-1',
    role: '旁听',
    joinedAt: t(8, 2),
  });
  assert.equal(observer.seatState, 'active');
  const rosterView = await service.roster(ct1.id);
  assert.equal(rosterView.seatsUsed, 0);
  assert.equal(rosterView.observers[0].person, 'ST-1');
});

test('未过先修但开课前可补的学员保留有条件位置，否则拒绝', async () => {
  const service = await emptyService();
  const { cl2, cm1 } = await seedSeries(service);

  const conditional = await service.submitEntry({
    lesson: cl2.id,
    person: 'ST-2',
    role: '在班',
    joinedAt: t(8),
  });
  assert.equal(conditional.seatState, 'conditional');
  assert.match(conditional.blockers[0], /先修未完成/);
  assert.equal((await service.roster(cl2.id)).seatsUsed, 0);

  // 开课前没有任何可补 CL-1 的补课节次
  const isolated = await service.createLesson({
    id: 'CL-9',
    track: 'ink-b',
    required: ['CL-99'],
    mode: '常规',
    capacity: 2,
    startsAt: t(14),
    endsAt: t(15),
  });
  await assertError('PREREQUISITE_UNMET', () =>
    service.submitEntry({ lesson: isolated.id, person: 'ST-2', role: '在班' }),
  );
  void cm1;
});

test('补课优先给相应进度缺课且本节可补的人', async () => {
  const service = await emptyService();
  const { cl1, cm1 } = await seedSeries(service);

  // ST-3 在 CL-1 所在进度在册但缺课（无完成结论），可补；ST-4 没有任何同序列在册事实
  await service.submitEntry({ lesson: cl1.id, person: 'ST-3', role: '在班', joinedAt: t(7, 50) });
  await service.submitEntry({ lesson: cm1.id, person: 'ST-3', role: '补课', joinedAt: t(8) });
  await assertError('NO_MAKEUP_TARGET', () =>
    service.submitEntry({ lesson: cm1.id, person: 'ST-4', role: '补课', joinedAt: t(8, 1) }),
  );
});

test('名额按有效轮候次序放给能参加的人，有条件者不挤掉可参加者', async () => {
  const service = await emptyService();
  const { cl2 } = await seedSeries(service);

  // 容量 2：一个正式在班（已完成 CL-1 的 ST-5），其余靠轮候
  await service.store.insert('completion', {
    id: 'CP-1',
    lesson: 'CL-1',
    person: 'ST-5',
    status: '完成',
    makeupCredit: null,
  });
  await service.submitEntry({ lesson: cl2.id, person: 'ST-5', role: '在班', joinedAt: t(7) });

  // 候补次序：ST-6（已完成先修，可直接参加）早于 ST-7（同序列在册但缺先修、有条件）
  await service.store.insert('completion', {
    id: 'CP-3',
    lesson: 'CL-1',
    person: 'ST-6',
    status: '完成',
    makeupCredit: null,
  });
  await service.submitEntry({ lesson: 'CL-1', person: 'ST-7', role: '在班', joinedAt: t(6, 30) });
  await service.submitEntry({ lesson: cl2.id, person: 'ST-6', role: '候补', joinedAt: t(8) });
  await service.submitEntry({ lesson: cl2.id, person: 'ST-7', role: '候补', joinedAt: t(8, 1) });

  const result = await service.resolveLesson(cl2.id);
  const outcomes = Object.fromEntries(result.changes.map((item) => [item.person, item.outcome]));
  assert.match(outcomes['ST-6'], /补位为在班/);
  assert.equal(outcomes['ST-7'], '保留有条件位置');

  const rosterView = await service.roster(cl2.id);
  assert.equal(rosterView.seatsRemaining, 0);
  assert.equal(rosterView.conditional[0].person, 'ST-7');
});

test('开课时缺有效补课证明的有条件位置被释放并按轮候补位', async () => {
  const service = await emptyService();
  const { cl2 } = await seedSeries(service);

  const conditional = await service.submitEntry({
    lesson: cl2.id,
    person: 'ST-8',
    role: '在班',
    joinedAt: t(7),
  });
  assert.equal(conditional.seatState, 'conditional');
  await service.store.insert('completion', {
    id: 'CP-2',
    lesson: 'CL-1',
    person: 'ST-9',
    status: '完成',
    makeupCredit: null,
  });
  await service.submitEntry({ lesson: cl2.id, person: 'ST-9', role: '候补', joinedAt: t(8) });

  const result = await service.resolveLesson(cl2.id);
  const released = result.changes.find((item) => item.person === 'ST-8');
  assert.match(released.outcome, /释放有条件位置/);
  const promoted = result.changes.find((item) => item.person === 'ST-9');
  assert.match(promoted.outcome, /补位为在班/);
  assert.equal(
    service.store.get('entry', conditional.id).seatState,
    'released',
  );
});

test('体验节次只能登记体验/旁听/候补，坐在同一教室不记正课', async () => {
  const service = await emptyService();
  const { ct1 } = await seedSeries(service);

  const trial = await service.submitEntry({
    lesson: ct1.id,
    person: 'ST-10',
    role: '体验',
    joinedAt: t(8),
  });
  assert.equal(trial.role, '体验');
  await assertError('TRIAL_ROLE', () =>
    service.submitEntry({ lesson: ct1.id, person: 'ST-11', role: '在班' }),
  );
  const rosterView = await service.roster(ct1.id);
  assert.equal(rosterView.seats[0].role, '体验');
});

test('满员后正式登记被拒，但候补与旁听仍可登记', async () => {
  const service = await emptyService();
  const { cl1 } = await seedSeries(service);
  await service.submitEntry({ lesson: cl1.id, person: 'A', role: '在班' });
  await service.submitEntry({ lesson: cl1.id, person: 'B', role: '在班' });
  await assertError('CAPACITY_FULL', () =>
    service.submitEntry({ lesson: cl1.id, person: 'C', role: '在班' }),
  );
  const wait = await service.submitEntry({ lesson: cl1.id, person: 'C', role: '候补' });
  const observer = await service.submitEntry({ lesson: cl1.id, person: 'D', role: '旁听' });
  assert.equal(wait.role, '候补');
  assert.equal(observer.role, '旁听');
});
