import { effectiveProof, hasCompleted, serviceHours } from './completion.mjs';
import { toMs } from './time.mjs';
import { notFound } from './errors.mjs';

/** 学员视角：学习历史、可继续的进度，以及候补/有条件位置的原因。 */
export function studentView(store, person) {
  const entries = store
    .filter('entry', (item) => item.person === person)
    .sort((a, b) => toMs(a.joinedAt ?? 0) - toMs(b.joinedAt ?? 0));

  const history = [];
  for (const entry of entries) {
    const lesson = store.get('lesson', entry.lesson);
    if (!lesson) {
      continue;
    }
    const completion = store.find(
      'completion',
      (item) => item.lesson === entry.lesson && item.person === person,
    );
    const proof = effectiveProof(store, entry.lesson, person);
    history.push({
      lesson: lesson.id,
      track: lesson.track,
      mode: lesson.mode,
      role: entry.role,
      seatState: entry.seatState ?? 'active',
      blockers: entry.blockers ?? [],
      lessonStartsAt: lesson.startsAt,
      completed: hasCompleted(store, person, lesson.id),
      completionStatus: completion?.status ?? null,
      makeupCredit: completion?.makeupCredit ?? null,
      lateCorrection: completion?.lateCorrection ?? false,
      needsPractice: completion?.needsPractice ?? false,
      proofId: proof?.id ?? null,
    });
  }

  // 可继续：未完成、尚未开课、且当前在册（含候补/有条件）的节次
  const now = Date.now();
  const openProgress = history
    .filter((item) => !item.completed && toMs(item.lessonStartsAt) > now)
    .map((item) => ({
      lesson: item.lesson,
      track: item.track,
      mode: item.mode,
      role: item.role,
      seatState: item.seatState,
      reason: item.blockers.join('；') || seatReason(item.role),
    }));

  const completedLessons = [
    ...new Set(
      store
        .filter('completion', (item) => item.person === person)
        .flatMap((item) =>
          item.status === '补课有效' && item.makeupCredit
            ? [item.makeupCredit]
            : item.status === '完成'
              ? [item.lesson]
              : [],
        ),
    ),
  ];

  return {
    person,
    completedLessons,
    history,
    openProgress,
  };
}

function seatReason(role) {
  switch (role) {
    case '候补':
      return '轮候中，按有效次序等待名额';
    case '旁听':
      return '旁听不占正式名额，不计正式完成';
    case '体验':
      return '体验参与，不计正课完成';
    case '实际到课':
      return '同次到课事实，待教学内容与授课人签认';
    default:
      return '在册';
  }
}

/** 志愿者视角：承诺、已授和可用服务凭据。 */
export function volunteerView(store, volunteerId) {
  const volunteer = store.get('volunteer', volunteerId);
  if (!volunteer) {
    throw notFound('volunteer', volunteerId);
  }
  const assignments = store
    .filter('assignment', (item) => item.teacher === volunteerId)
    .sort((a, b) => toMs(a.reportedAt ?? a.fromAt ?? 0) - toMs(b.reportedAt ?? b.fromAt ?? 0))
    .map((item) => {
      const lesson = store.get('lesson', item.lesson);
      return {
        assignmentId: item.id,
        lesson: item.lesson,
        track: lesson?.track ?? null,
        source: item.source,
        status: item.status,
        qualified: item.qualified ?? volunteer.classes.includes(lesson?.track),
        seatState: item.seatState ?? 'active',
        fromAt: item.fromAt ?? null,
        toAt: item.toAt ?? null,
        reportedAt: item.reportedAt ?? null,
      };
    });

  const hours = serviceHours(store, volunteerId);
  const credits = store
    .filter('credit', (item) => item.volunteer === volunteerId)
    .map((item) => ({
      creditId: item.id,
      assignment: item.assignment,
      targetLesson: item.lesson,
      status: item.status ?? '待确认',
      requestedAt: item.requestedAt,
    }));

  // 可用凭据：授课确认、未被任何抵课申请占用
  const usedAssignments = new Set(store.list('credit').map((item) => item.assignment));
  const availableVouchers = assignments
    .filter((item) => item.status === '授课确认' && !usedAssignments.has(item.assignmentId))
    .map((item) => item.assignmentId);

  return {
    volunteer: volunteerId,
    classes: volunteer.classes,
    promisedIntervals: volunteer.promisedIntervals,
    assignments,
    taught: assignments.filter((item) => item.status === '授课确认'),
    serviceMinutes: hours.totalMinutes,
    serviceIntervals: hours.mergedIntervals,
    creditApplications: credits,
    availableVouchers,
  };
}

/** 社区视角：节次名册与开课阻碍——讲师、资格还是未确认记录。 */
export function communityView(store, lessonId) {
  const lesson = store.get('lesson', lessonId);
  if (!lesson) {
    throw notFound('lesson', lessonId);
  }
  const assignments = store.filter('assignment', (item) => item.lesson === lessonId);
  const blockers = [];

  const active = assignments.filter(
    (item) => item.seatState !== 'released' && item.status !== '临时离开',
  );
  const confirmed = active.filter((item) => item.status === '授课确认');
  const promised = active.filter((item) => item.status === '接班');

  if (confirmed.length === 0 && promised.length === 0) {
    blockers.push({ type: '讲师', message: '没有已确认带课人，也没有有效接班承诺' });
  } else if (confirmed.length === 0) {
    blockers.push({ type: '未确认记录', message: '只有接班承诺，缺少授课确认，尚不能记完成' });
  }

  for (const item of confirmed) {
    const volunteerRecord = store.get('volunteer', item.teacher);
    const qualified =
      item.qualified ?? volunteerRecord?.classes.includes(lesson.track) ?? false;
    if (!qualified) {
      blockers.push({
        type: '资格',
        message: `授课人 ${item.teacher} 不具备 ${lesson.track} 资格，本段只能按体验处理`,
      });
    }
  }

  const entries = store.filter('entry', (item) => item.lesson === lessonId);
  const conditional = entries.filter((item) => item.seatState === 'conditional');
  for (const entry of conditional) {
    blockers.push({
      type: '未确认记录',
      message: `学员 ${entry.person} 先修缺有效补课证明：${(entry.blockers ?? []).join('；')}`,
    });
  }

  const pendingAdjustments = store.filter(
    'adjustment',
    (item) => item.lesson === lessonId && item.status === '待本人确认',
  );
  for (const adjustment of pendingAdjustments) {
    blockers.push({
      type: '未确认记录',
      message: `转体验段 ${adjustment.id} 等待学员 ${adjustment.person} 本人确认`,
    });
  }

  const unprovenAttendance = entries.filter(
    (item) =>
      (item.role === '在班' || item.role === '补课' || item.role === '实际到课') &&
      !store.find(
        'completion',
        (completion) =>
          completion.lesson === lessonId &&
          completion.person === item.person &&
          completion.status !== '未完成',
      ),
  );
  for (const entry of unprovenAttendance) {
    blockers.push({
      type: '未确认记录',
      message: `学员 ${entry.person} 有到课/在册但缺合规签认或内容不符，未记正式完成`,
    });
  }

  return {
    lesson,
    teacherPlan: assignments.map((item) => ({
      assignmentId: item.id,
      teacher: item.teacher,
      source: item.source,
      status: item.status,
      qualified:
        item.qualified ??
        store.get('volunteer', item.teacher)?.classes.includes(lesson.track) ??
        false,
      seatState: item.seatState ?? 'active',
    })),
    blockers,
    canOpen: blockers.filter((item) => item.type !== '未确认记录').length === 0,
  };
}
