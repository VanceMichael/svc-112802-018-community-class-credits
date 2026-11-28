import { DomainError, badRequest, notFound } from './errors.mjs';
import { covers, intervalOf, overlaps, toMs } from './time.mjs';

const DECISION_STATUSES = new Set(['接班']);

function volunteerOrFail(store, volunteerId) {
  const volunteer = store.get('volunteer', volunteerId);
  if (!volunteer) {
    throw notFound('volunteer', volunteerId);
  }
  return volunteer;
}

function lessonOrFail(store, lessonId) {
  const lesson = store.get('lesson', lessonId);
  if (!lesson) {
    throw notFound('lesson', lessonId);
  }
  return lesson;
}

/** 同一时段只能由一个班占用这位老师（同节次的共同开课不算冲突）。 */
function teacherConflict(store, volunteerId, lessonId, interval, ignoreId = null) {
  return store
    .filter(
      'assignment',
      (item) =>
        item.teacher === volunteerId &&
        item.id !== ignoreId &&
        item.lesson !== lessonId &&
        (item.status === '接班' || item.status === '授课确认') &&
        item.seatState !== 'released',
    )
    .some((item) => {
      const other = store.get('lesson', item.lesson);
      return other && overlaps(intervalOf(other), interval);
    });
}

function openAssignmentsForLesson(store, lessonId) {
  return store.filter(
    'assignment',
    (item) => item.lesson === lessonId && (item.status === '接班' || item.status === '授课确认'),
  );
}

export function acceptAssignment(store, input) {
  const { lesson: lessonId, teacher, source, reportedAt = new Date().toISOString() } = input;
  if (!lessonId || !teacher || !source) {
    throw badRequest('接班需要 lesson、teacher、source');
  }
  const lesson = lessonOrFail(store, lessonId);
  const volunteer = volunteerOrFail(store, teacher);
  if (!volunteer.classes.includes(lesson.track)) {
    throw new DomainError(
      'TEACHER_UNQUALIFIED',
      `讲师 ${teacher} 不具备 ${lesson.track} 带课资格`,
      { details: { teacher, classes: volunteer.classes } },
    );
  }
  if (
    !volunteer.promisedIntervals.some((interval) =>
      covers([toMs(interval[0]), toMs(interval[1])], intervalOf(lesson)),
    )
  ) {
    throw new DomainError(
      'OUTSIDE_PROMISED_INTERVAL',
      `讲师 ${teacher} 报出的可服务时段不覆盖节次 ${lessonId}`,
    );
  }
  if (teacherConflict(store, teacher, lessonId, intervalOf(lesson))) {
    throw new DomainError('TEACHER_SLOT_TAKEN', `讲师 ${teacher} 同一时段已被另一节次占用`);
  }
  return store.insert('assignment', {
    id: store.nextId('assignment'),
    lesson: lessonId,
    teacher,
    source,
    status: '接班',
    reportedAt,
  });
}

/**
 * 讲师临时被占用：只调整仍未开课的有关承诺，不以新决定重改已授课事实。
 */
export function reportTemporaryLeave(store, input) {
  const { assignment: assignmentId, reportedAt = new Date().toISOString(), reason = null } = input;
  if (!assignmentId) {
    throw badRequest('临时离开需要 assignment 编号');
  }
  const assignment = store.require('assignment', assignmentId);
  const lesson = lessonOrFail(store, assignment.lesson);

  if (assignment.status === '授课确认') {
    throw new DomainError('FACT_LOCKED', '授课确认是已授事实，不能按临时占用撤回或重改');
  }
  if (assignment.status !== '接班') {
    throw new DomainError('NOT_PROMISED', `安排当前状态为 ${assignment.status}，无法标记临时离开`);
  }
  if (toMs(reportedAt) >= toMs(lesson.startsAt)) {
    throw new DomainError(
      'LESSON_ALREADY_OPEN',
      '节次已经开课，未开课承诺之外的调整按实际授课事实处理',
    );
  }

  return store.update('assignment', assignmentId, {
    status: '临时离开',
    reportedAt,
    reason,
  });
}

export function confirmTeaching(store, input) {
  const {
    lesson: lessonId,
    teacher,
    source,
    fromAt,
    toAt,
    reportedAt = new Date().toISOString(),
  } = input;
  if (!lessonId || !teacher || !source || !fromAt || !toAt) {
    throw badRequest('授课确认需要 lesson、teacher、source、fromAt、toAt');
  }
  const lesson = lessonOrFail(store, lessonId);
  volunteerOrFail(store, teacher);
  const taughtInterval = [toMs(fromAt), toMs(toAt)];
  if (taughtInterval[1] <= taughtInterval[0]) {
    throw badRequest('授课结束时间必须晚于开始时间');
  }
  if (teacherConflict(store, teacher, lessonId, taughtInterval)) {
    throw new DomainError('TEACHER_SLOT_TAKEN', `讲师 ${teacher} 同一时段已被另一节次占用`);
  }
  const record = {
    id: store.nextId('assignment'),
    lesson: lessonId,
    teacher,
    source,
    status: '授课确认',
    fromAt,
    toAt,
    reportedAt,
  };
  // 资格情况留痕，供开课阻碍与体验段调整核对，不阻止代课人先接触体验学员
  const volunteer = store.get('volunteer', teacher);
  record.qualified = volunteer.classes.includes(lesson.track);
  return store.insert('assignment', record);
}

/**
 * 代课人能接触初次体验学员但未获进阶课资格时，运营员把其中一段改成体验。
 * 仍需本人确认参加；其余部分按实际合规安排判断可否算补课。
 */
export function convertSegmentToTrial(store, input) {
  const {
    lesson: lessonId,
    teacher,
    person,
    confirmed = false,
    operator,
    reason = null,
    requestedAt = new Date().toISOString(),
  } = input;
  if (!lessonId || !teacher || !person || !operator) {
    throw badRequest('体验段调整需要 lesson、teacher、person、operator');
  }
  const lesson = lessonOrFail(store, lessonId);
  const volunteer = volunteerOrFail(store, teacher);
  if (volunteer.classes.includes(lesson.track)) {
    throw new DomainError(
      'TEACHER_QUALIFIED',
      `讲师 ${teacher} 已具备 ${lesson.track} 资格，无需降级为体验段`,
    );
  }
  const entry = store.find(
    'entry',
    (item) => item.lesson === lessonId && item.person === person && item.seatState !== 'released',
  );
  if (!entry) {
    throw notFound('entry', `${lessonId}/${person}`);
  }
  const id = store.nextId('adjustment');
  const record = {
    id,
    lesson: lessonId,
    teacher,
    person,
    operator,
    kind: '转体验段',
    targetTrack: 'sampler',
    personConfirmed: Boolean(confirmed),
    reason,
    requestedAt,
    status: confirmed ? '已确认' : '待本人确认',
  };
  if (confirmed && (entry.role === '在班' || entry.role === '补课')) {
    store.update('entry', entry.id, { role: '体验', adjustedBy: id });
  }
  return store.insert('adjustment', record);
}

export function confirmAdjustment(store, adjustmentId, confirmedAt = new Date().toISOString()) {
  const adjustment = store.require('adjustment', adjustmentId);
  if (adjustment.kind !== '转体验段') {
    throw badRequest('只能确认转体验段调整');
  }
  const entry = store.find(
    'entry',
    (item) =>
      item.lesson === adjustment.lesson &&
      item.person === adjustment.person &&
      item.seatState !== 'released',
  );
  if (entry && (entry.role === '在班' || entry.role === '补课')) {
    store.update('entry', entry.id, { role: '体验', adjustedBy: adjustment.id });
  }
  return store.update('adjustment', adjustmentId, {
    personConfirmed: true,
    status: '已确认',
    confirmedAt,
  });
}

/**
 * 重新安排老师和内容时，守住学员已经取得且仍符合新安排的顺位。
 * 返回保留顺位与被释放的在册记录。
 */
export function reassignLesson(store, lessonId, patch = {}) {
  const lesson = lessonOrFail(store, lessonId);
  if (toMs(lesson.startsAt) <= Date.now() && patch.track && patch.track !== lesson.track) {
    throw new DomainError('FACT_LOCKED', '节次已开课后不能改变教学内容');
  }
  const next = { ...lesson, ...patch, id: lessonId };
  store.update('lesson', lessonId, next);

  const entries = store.filter(
    'entry',
    (item) => item.lesson === lessonId && item.seatState !== 'released',
  );
  const changes = [];
  for (const entry of entries) {
    if (entry.role === '候补' || entry.role === '旁听' || entry.role === '实际到课') {
      continue;
    }
    const stillFits =
      next.mode === '体验'
        ? false
        : (next.required ?? []).every((requiredId) =>
            // 已取得且仍符合新安排的完成与顺位予以保留
            store.find(
              'completion',
              (completion) =>
                completion.person === entry.person &&
                (completion.lesson === requiredId || completion.makeupCredit === requiredId) &&
                (completion.status === '完成' || completion.status === '补课有效'),
            ),
          );
    if (!stillFits) {
      store.update('entry', entry.id, {
        seatState: 'released',
        blockers: ['重排后不再符合先修要求，顺位释放回轮候'],
      });
      changes.push({ entryId: entry.id, person: entry.person, outcome: '释放顺位' });
    } else {
      changes.push({ entryId: entry.id, person: entry.person, outcome: '保留顺位' });
    }
  }
  for (const assignment of openAssignmentsForLesson(store, lessonId)) {
    if (DECISION_STATUSES.has(assignment.status) && toMs(lesson.startsAt) > Date.now()) {
      store.update('assignment', assignment.id, {
        seatState: 'released',
        blockers: ['节次重排，原接班承诺待重新确认'],
      });
      changes.push({ assignmentId: assignment.id, outcome: '承诺待重新确认' });
    }
  }
  return { lesson: store.get('lesson', lessonId), changes };
}
