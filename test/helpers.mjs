import assert from 'node:assert/strict';
import { Store } from '../lib/domain/store.mjs';
import { createService } from '../lib/server/service.mjs';
import { DomainError } from '../lib/domain/errors.mjs';

export async function assertError(code, fn) {
  try {
    await fn();
  } catch (error) {
    if (!(error instanceof DomainError)) {
      throw error;
    }
    assert.equal(error.code, code, `预期错误码 ${code}，实际 ${error.code}（${error.message}）`);
    return error;
  }
  throw new Error(`预期抛出 ${code}，但没有抛错`);
}

export async function emptyService() {
  return createService(new Store());
}

const DAY = '2026-12-10';

/** 构造一套可复用的课程序列：CL-1 -> CL-2（常规），CM-1 可补 CL-1，CT-1 体验。 */
export async function seedSeries(service, { day = DAY } = {}) {
  const cl1 = await service.createLesson({
    id: 'CL-1',
    track: 'ink-a',
    required: [],
    mode: '常规',
    capacity: 2,
    startsAt: `${day}T09:00:00+08:00`,
    endsAt: `${day}T10:00:00+08:00`,
    source: '社区东',
  });
  const cl2 = await service.createLesson({
    id: 'CL-2',
    track: 'ink-a',
    required: ['CL-1'],
    mode: '常规',
    capacity: 2,
    startsAt: `${day}T11:00:00+08:00`,
    endsAt: `${day}T12:00:00+08:00`,
    source: '社区东',
  });
  const cm1 = await service.createLesson({
    id: 'CM-1',
    track: 'ink-a',
    required: [],
    mode: '补课',
    capacity: 2,
    canReplace: ['CL-1'],
    startsAt: `${day}T10:00:00+08:00`,
    endsAt: `${day}T10:45:00+08:00`,
    source: '社区西',
  });
  const ct1 = await service.createLesson({
    id: 'CT-1',
    track: 'sampler',
    required: [],
    mode: '体验',
    capacity: 4,
    startsAt: `${day}T10:00:00+08:00`,
    endsAt: `${day}T10:45:00+08:00`,
    source: '社区西',
  });
  return { cl1, cl2, cm1, ct1 };
}

export async function seedVolunteers(service) {
  await service.store.insert('volunteer', {
    id: 'V-A',
    classes: ['ink-a', 'sampler'],
    promisedIntervals: [['2026-12-10T08:00+08:00', '2026-12-10T13:00+08:00']],
  });
  await service.store.insert('volunteer', {
    id: 'V-B',
    classes: ['sampler'],
    promisedIntervals: [['2026-12-10T08:00+08:00', '2026-12-10T13:00+08:00']],
  });
}

export function t(hour, minute = 0) {
  return `2026-12-10T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+08:00`;
}
