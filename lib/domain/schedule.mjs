import { DomainError, badRequest, notFound } from './errors.mjs';
import { intervalOf, overlaps, toMs } from './time.mjs';
import { hasCompleted, missingMakeupTargets } from './completion.mjs';

/** 占用正式名额的在册角色；候补与旁听不占座。 */
const OCCUPYING_ROLES = new Set(['在班', '补课', '体验']);
/** 需要在同一时段做唯一占位确认的角色。 */
const FORMAL_ROLES = new Set(['在班', '补课', '候补']);
export const ROLES = ['在班', '补课', '候补', '体验', '旁听', '实际到课'];

function lessonExists(store, lessonId) {
  const lesson = store.get('lesson', lessonId);
  if (!lesson) {
    throw notFound('lesson', lessonId);
  }
  return lesson;
}

function activeEntries(store, lessonId) {
  return store.filter(
    'entry',
    (item) => item.lesson === lessonId && item.seatState !== 'released',
  );
}

function hasTimeConflict(store, person, lesson, ignoreLesson = null) {
  const target = intervalOf(lesson);
  return store
    .filter(
      'entry',
      (item) =>
        item.person === person &&
        item.lesson !== ignoreLesson &&
        item.seatState !== 'released' &&
        FORMAL_ROLES.has(item.role),
    )
    .some((item) => {
      const otherLesson = store.get('lesson', item.lesson);
      return otherLesson && overlaps(intervalOf(otherLesson), target);
    });
}

function unmetPrerequisites(store, person, lesson) {
  return (lesson.required ?? []).filter((requiredId) => !hasCompleted(store, person, requiredId));
}

/** 开课前是否存在可补上未完成先修的合规补课节次。 */
function hasConditionalPath(store, person, lesson) {
  const start = toMs(lesson.startsAt);
  return (lesson.required ?? []).some((requiredId) => {
    if (hasCompleted(store, person, requiredId)) {
      return false;
    }
    return store
      .filter('lesson', (other) => other.mode === '补课' && toMs(other.endsAt) <= start)
      .some((other) => (other.canReplace ?? []).includes(requiredId));
  });
}

export function createLesson(store, input) {
  const {
    id,
    track,
    required = [],
    mode,
    capacity,
    canReplace = [],
    startsAt,
    endsAt,
    source = null,
  } = input;
  if (!track || !mode || !Number.isInteger(capacity) || capacity <= 0 || !startsAt || !endsAt) {
    throw badRequest('节次需要 track、mode、正整数 capacity、startsAt、endsAt');
  }
  if (toMs(endsAt) <= toMs(startsAt)) {
    throw badRequest('节次结束时间必须晚于开始时间');
  }
  if (!['常规', '补课', '体验'].includes(mode)) {
    throw badRequest("mode 只能是 常规、补课 或 体验");
  }
  const lessonId = id ?? store.nextId('lesson');
  if (store.get('lesson', lessonId)) {
    throw new DomainError('DUPLICATE_ID', `节次编号已存在：${lessonId}`);
  }
  return store.insert('lesson', {
    id: lessonId,
    track,
    required,
    mode,
    capacity,
    canReplace,
    startsAt,
    endsAt,
    source,
  });
}

export function submitEntry(store, input) {
  const { lesson: lessonId, person, role, joinedAt = new Date().toISOString(), note = null } = input;
  if (!lessonId || !person || !role) {
    throw badRequest('在册记录需要 lesson、person、role');
  }
  if (!ROLES.includes(role)) {
    throw badRequest(`role 只能是 ${ROLES.join('、')}`);
  }
  const lesson = lessonExists(store, lessonId);

  if (role === '实际到课') {
    return store.insert('entry', {
      id: store.nextId('entry'),
      person,
      lesson: lessonId,
      role,
      joinedAt,
      note,
    });
  }

  const duplicate = store.find(
    'entry',
    (item) => item.lesson === lessonId && item.person === person && item.seatState !== 'released',
  );
  if (duplicate) {
    throw new DomainError('DUPLICATE_ENTRY', `${person} 在节次 ${lessonId} 已有在册记录`);
  }

  if (FORMAL_ROLES.has(role) && hasTimeConflict(store, person, lesson)) {
    throw new DomainError(
      'SLOT_TAKEN',
      `${person} 在同一时段已有正式占位，一个时段只能确认一次`,
      { details: { person, lesson: lessonId } },
    );
  }

  let seatState = 'active';
  let blockers = [];

  if (role === '在班') {
    if (lesson.mode === '体验') {
      throw new DomainError('TRIAL_ROLE', '体验节次不能登记在班，请使用体验角色');
    }
    const unmet = unmetPrerequisites(store, person, lesson);
    if (unmet.length > 0) {
      if (hasConditionalPath(store, person, lesson)) {
        seatState = 'conditional';
        blockers = [`先修未完成：${unmet.join('、')}，可在开课前凭合规补课补正`];
      } else {
        throw new DomainError(
          'PREREQUISITE_UNMET',
          `${person} 未通过先修 ${unmet.join('、')} 且开课前无补课机会`,
          { details: { unmet } },
        );
      }
    }
  } else if (role === '补课') {
    if (lesson.mode !== '补课') {
      throw new DomainError('NOT_MAKEUP_LESSON', `节次 ${lessonId} 不是补课节次`);
    }
    const missing = missingMakeupTargets(store, person, lesson);
    if (missing.length === 0) {
      throw new DomainError('NO_MAKEUP_TARGET', `${person} 没有节次 ${lessonId} 可补的缺课`);
    }
  } else if (role === '体验') {
    if (lesson.mode !== '体验') {
      throw new DomainError('NOT_TRIAL_LESSON', `节次 ${lessonId} 不是体验节次`);
    }
  }

  if (OCCUPYING_ROLES.has(role) && seatState !== 'conditional') {
    const used = activeEntries(store, lessonId).filter((item) =>
      OCCUPYING_ROLES.has(item.role),
    ).length;
    if (used >= lesson.capacity) {
      throw new DomainError('CAPACITY_FULL', `节次 ${lessonId} 名额已满，可登记候补`);
    }
  }

  return store.insert('entry', {
    id: store.nextId('entry'),
    person,
    lesson: lessonId,
    role,
    seatState,
    blockers,
    joinedAt,
    note,
  });
}

function canAttend(store, entry, lesson) {
  if (lesson.mode === '补课') {
    return missingMakeupTargets(store, entry.person, lesson).length > 0;
  }
  if (lesson.mode === '体验') {
    return true;
  }
  const unmet = unmetPrerequisites(store, entry.person, lesson);
  if (unmet.length === 0) {
    return true;
  }
  // 仍有补课机会的学员保留有条件位置，但不能挤掉已能参加的轮候者
  return hasConditionalPath(store, entry.person, lesson) ? 'conditional' : false;
}

/**
 * 开课处理：先解决有条件位置，再按有效轮候次序（joinedAt 先到先得）
 * 把名额放给能够参加的人。已授事实不受影响。
 */
export function resolveAtStart(store, lessonId) {
  const lesson = lessonExists(store, lessonId);
  const entries = activeEntries(store, lessonId);
  const changes = [];

  for (const entry of entries.filter((item) => item.seatState === 'conditional')) {
    const unmet = unmetPrerequisites(store, entry.person, lesson);
    if (unmet.length === 0) {
      store.update('entry', entry.id, { seatState: 'confirmed', blockers: [] });
      changes.push({ entryId: entry.id, person: entry.person, outcome: '条件已满足，转正式' });
    } else {
      store.update('entry', entry.id, {
        seatState: 'released',
        blockers: [`开课仍缺有效补课证明：${unmet.join('、')}`],
      });
      changes.push({ entryId: entry.id, person: entry.person, outcome: '释放有条件位置' });
    }
  }

  const waitlist = entries
    .filter((item) => item.role === '候补')
    .sort((a, b) => toMs(a.joinedAt) - toMs(b.joinedAt));

  const freeSeats = () => {
    const used = activeEntries(store, lessonId).filter((item) =>
      OCCUPYING_ROLES.has(item.role),
    ).length;
    return lesson.capacity - used;
  };

  for (const entry of waitlist) {
    const eligibility = canAttend(store, entry, lesson);
    if (!eligibility) {
      store.update('entry', entry.id, {
        blockers: ['未通过先修且开课前没有合规补课机会，不能占用正式名额'],
      });
      changes.push({ entryId: entry.id, person: entry.person, outcome: '无法参加，不予补位' });
      continue;
    }
    if (eligibility === 'conditional') {
      // 有条件位置不占正式名额，即使名额已满也要保留并说明原因
      store.update('entry', entry.id, {
        seatState: 'conditional',
        blockers: ['轮候者仍缺先修，保留有条件位置，不占用正式名额'],
      });
      changes.push({ entryId: entry.id, person: entry.person, outcome: '保留有条件位置' });
      continue;
    }
    if (freeSeats() <= 0) {
      store.update('entry', entry.id, {
        blockers: ['正式名额已被先前轮候者占用，继续等待'],
      });
      changes.push({ entryId: entry.id, person: entry.person, outcome: '名额已满，继续轮候' });
      continue;
    }
    const promotedRole = lesson.mode === '补课' ? '补课' : lesson.mode === '体验' ? '体验' : '在班';
    store.update('entry', entry.id, {
      role: promotedRole,
      seatState: 'promoted',
      promotedFrom: '候补',
      blockers: [],
    });
    changes.push({ entryId: entry.id, person: entry.person, outcome: `按轮候次序补位为${promotedRole}` });
  }

  return { lesson: lessonId, capacity: lesson.capacity, changes };
}

/** 节次名册：正式名额、轮候、有条件/旁听分别列示，避免同名签到混淆。 */
export function roster(store, lessonId) {
  const lesson = lessonExists(store, lessonId);
  const entries = store.filter('entry', (item) => item.lesson === lessonId);
  const sortByTime = (a, b) => toMs(a.joinedAt ?? 0) - toMs(b.joinedAt ?? 0);
  const pick = (predicate) => entries.filter(predicate).sort(sortByTime);

  const seats = pick(
    (item) => OCCUPYING_ROLES.has(item.role) && item.seatState !== 'released',
  );
  const conditional = pick((item) => item.seatState === 'conditional');
  const waitlist = pick((item) => item.role === '候补' && item.seatState !== 'released');
  const observers = pick((item) => item.role === '旁听');
  const checkIns = pick((item) => item.role === '实际到课');

  return {
    lesson,
    seats,
    conditional,
    waitlist,
    observers,
    checkIns,
    seatsUsed: seats.filter((item) => item.seatState !== 'conditional').length,
    seatsRemaining: Math.max(
      0,
      lesson.capacity - seats.filter((item) => item.seatState !== 'conditional').length,
    ),
  };
}
