import { DomainError, badRequest, notFound } from './errors.mjs';
import { intervalOf, mergeIntervals, minutesBetween, overlaps, toMs } from './time.mjs';

/**
 * 从 substitution 标识解析实际教学内容所属课程序列。
 * null 表示按节次原定内容授课；标识可能以课程序列开头，
 * 而序列本身允许含连字符（如 ink-a-makeup-7 -> ink-a，sampler-only -> sampler），
 * 因此按已知课程序列做最长前缀匹配，匹配不上再回退到第一段。
 */
export function effectiveTrack(store, lesson, substitution) {
  if (substitution === null || substitution === undefined) {
    return lesson.track;
  }
  const label = String(substitution);
  const tracks = [...new Set(store.filter('lesson', () => true).map((item) => item.track))];
  const matched = tracks
    .filter((track) => label === track || label.startsWith(track + '-'))
    .sort((a, b) => b.length - a.length)[0];
  return matched ?? label.split('-')[0];
}

function proofsFor(store, lessonId, person) {
  return store
    .filter('proof', (proof) => proof.lesson === lessonId && proof.person === person)
    .sort((a, b) => toMs(a.recordedAt ?? 0) - toMs(b.recordedAt ?? 0));
}

/** 取生效签认：被后续 proof.revises 取代的旧签认不再生效。 */
export function effectiveProof(store, lessonId, person) {
  const proofs = proofsFor(store, lessonId, person);
  if (proofs.length === 0) {
    return undefined;
  }
  const revised = new Set(proofs.filter((proof) => proof.revises).map((proof) => proof.revises));
  const heads = proofs.filter((proof) => !revised.has(proof.id));
  return heads[heads.length - 1] ?? proofs[proofs.length - 1];
}

export function recordProof(store, input) {
  const { lesson, person, actors, substitution = null, revises = null, recordedAt } = input;
  if (!lesson || !person || !Array.isArray(actors) || actors.length < 2 || !recordedAt) {
    throw badRequest('签认需要 lesson、person、至少两位 actors 和 recordedAt');
  }
  const lessonRecord = store.get('lesson', lesson);
  if (!lessonRecord) {
    throw notFound('lesson', lesson);
  }
  const entry = store.find('entry', (item) => item.lesson === lesson && item.person === person);
  if (!entry) {
    throw new DomainError('NO_ENTRY', `学员 ${person} 没有节次 ${lesson} 的在册记录，不能签认`, {
      details: { lesson, person },
    });
  }
  if (!actors.includes(person)) {
    throw badRequest('签认 actors 必须包含学员本人');
  }
  if (revises) {
    const previous = store.get('proof', revises);
    if (!previous) {
      throw notFound('proof', revises);
    }
    if (previous.lesson !== lesson || previous.person !== person) {
      throw new DomainError('BAD_REVISION', `被更正的签认 ${revises} 与本节学员不匹配`);
    }
  }
  const teacherActors = actors.filter((actor) => actor !== person);
  const confirmedTeacher = teacherActors.find((actor) =>
    store.find(
      'assignment',
      (item) =>
        item.lesson === lesson &&
        item.teacher === actor &&
        item.status === '授课确认' &&
        toMs(item.fromAt) <= toMs(recordedAt),
    ),
  );
  if (!confirmedTeacher) {
    throw new DomainError(
      'UNCONFIRMED_TEACHING',
      `节次 ${lesson} 缺少在 ${recordedAt} 前已确认授课的讲师签认`,
      { details: { lesson, actors } },
    );
  }

  const id = store.nextId('proof');
  const record = { id, lesson, person, actors, substitution, revises, recordedAt };
  return store.insert('proof', record);
}

/** 学员在某节次的实际到课证据：生效签认或“实际到课”在册记录。 */
export function attendanceEvidence(store, lessonId, person) {
  const proof = effectiveProof(store, lessonId, person);
  const checkIn = store.find(
    'entry',
    (item) => item.lesson === lessonId && item.person === person && item.role === '实际到课',
  );
  return { proof, checkIn };
}

/** 晚到签认：签认/更正到达时，该学员同序列下一节已经开课。 */
export function isLateCorrection(store, lesson, person, recordedAt) {
  const at = toMs(recordedAt);
  const lessonEnds = toMs(lesson.endsAt);
  return store
    .filter('lesson', (other) => other.track === lesson.track && other.id !== lesson.id)
    .some((other) => toMs(other.startsAt) > lessonEnds && toMs(other.startsAt) < at);
}

/**
 * 评估一节次对某学员的结业结论。需要同时具备：
 * 同次学员签到、确认的教学内容、实际授课人签认。
 * 旁听/体验内容不产生正式完成；补课时把有效证明记到被补节次上。
 */
export function evaluateLesson(store, lessonId, person, evaluatedAt = new Date().toISOString()) {
  const lesson = store.get('lesson', lessonId);
  if (!lesson) {
    throw notFound('lesson', lessonId);
  }
  const ownEntry = store.find('entry', (item) => item.lesson === lessonId && item.person === person);
  if (!ownEntry) {
    throw new DomainError('NO_ENTRY', `学员 ${person} 没有节次 ${lessonId} 的在册记录`);
  }

  const { proof, checkIn } = attendanceEvidence(store, lessonId, person);
  const reasons = [];
  if (!proof) {
    reasons.push('缺少经过确认的签到与授课人签认');
  }
  if (!checkIn && !proof) {
    reasons.push('缺少同次学员签到');
  }

  let teacher = null;
  let teacherQualified = false;
  let contentQualified = false;
  let track = lesson.track;
  let late = false;

  if (proof) {
    track = effectiveTrack(store, lesson, proof.substitution);
    late = isLateCorrection(store, lesson, person, proof.recordedAt);
    teacher = proof.actors.find((actor) => actor !== person) ?? null;
    if (teacher) {
      const volunteer = store.get('volunteer', teacher);
      const assignment = store.find(
        'assignment',
        (item) =>
          item.lesson === lessonId && item.teacher === teacher && item.status === '授课确认',
      );
      if (!volunteer) {
        reasons.push(`授课人 ${teacher} 不是在册志愿者`);
      } else if (!assignment) {
        reasons.push(`授课人 ${teacher} 缺少本节授课确认`);
      } else if (!volunteer.classes.includes(track)) {
        reasons.push(`授课人 ${teacher} 不具备 ${track} 带课资格`);
      } else {
        teacherQualified = true;
      }
    }
    contentQualified = track === lesson.track;
    if (!contentQualified) {
      reasons.push(`实际内容为 ${track}，与节次原定序列 ${lesson.track} 不一致`);
    }
  }

  const attended = Boolean(proof || checkIn);
  const isObserver = ownEntry.role === '旁听';
  let status;
  let makeupCredit = null;

  if (isObserver || (proof && !contentQualified)) {
    status = '体验';
  } else if (!attended) {
    status = '未完成';
    reasons.push('没有同次到课记录');
  } else if (!proof || !teacherQualified || !contentQualified) {
    status = '未完成';
  } else if (lesson.mode === '补课') {
    // 补课内容合规（同序列）时，判断本节是否确实能补上某节缺课
    const missing = missingMakeupTargets(store, person, lesson);
    if (missing.length === 0) {
      status = '未完成';
      reasons.push('学员没有本节可补的缺课节次');
    } else {
      status = '补课有效';
      makeupCredit = missing[0];
    }
  } else {
    const unmet = (lesson.required ?? []).filter(
      (requiredId) => !hasCompleted(store, person, requiredId),
    );
    if (unmet.length > 0) {
      status = '未完成';
      reasons.push(`先修节次尚未完成：${unmet.join('、')}`);
    } else {
      status = '完成';
    }
  }

  const existing = store.find(
    'completion',
    (item) => item.lesson === lessonId && item.person === person,
  );
  const record = {
    id: existing?.id ?? store.nextId('completion'),
    lesson: lessonId,
    person,
    status,
    proofId: proof?.id ?? null,
    teacher,
    attended,
    contentTrack: track,
    contentQualified,
    teacherQualified,
    makeupCredit,
    lateCorrection: late,
    needsPractice: late && status !== '完成' && status !== '补课有效',
    reasons,
    evaluatedAt,
  };
  return existing ? store.update('completion', existing.id, record) : store.insert('completion', record);
}

/** 学员在某节次缺课且该补课节次允许补的节次。 */
export function missingMakeupTargets(store, person, makeupLesson) {
  const canReplace = makeupLesson.canReplace ?? [];
  // 只有已在相应进度上（同序列有在册事实，或已有该序列完成结论）的学员才谈得上缺课
  const inTrack =
    store
      .filter('entry', (item) => item.person === person)
      .some((item) => {
        const lesson = store.get('lesson', item.lesson);
        return lesson?.track === makeupLesson.track;
      }) ||
    store
      .filter('completion', (item) => item.person === person)
      .some((item) => {
        const lesson = store.get('lesson', item.lesson);
        return lesson?.track === makeupLesson.track;
      });
  if (!inTrack) {
    return [];
  }
  return canReplace.filter((lessonId) => !hasCompleted(store, person, lessonId));
}

/**
 * 正式完成判定：常规节次“完成”，或被补节次拿到“补课有效”。
 * 旁听、体验、未确认记录一律不算。
 */
export function hasCompleted(store, person, lessonId) {
  const direct = store.find(
    'completion',
    (item) =>
      item.person === person &&
      item.lesson === lessonId &&
      (item.status === '完成' || item.status === '补课有效'),
  );
  if (direct) {
    return true;
  }
  return store
    .filter('completion', (item) => item.person === person && item.status === '补课有效')
    .some((item) => item.makeupCredit === lessonId);
}

/** 志愿者实际服务时长：合并相交/相接区间，两个工坊共同开课只统计一次。 */
export function serviceHours(store, volunteerId) {
  const assignments = store.filter(
    'assignment',
    (item) =>
      item.teacher === volunteerId &&
      item.status === '授课确认' &&
      Boolean(item.fromAt) &&
      Boolean(item.toAt),
  );
  const intervals = mergeIntervals(
    assignments.map((item) => [toMs(item.fromAt), toMs(item.toAt)]),
  );
  return {
    volunteer: volunteerId,
    assignments: assignments.map((item) => ({
      assignmentId: item.id,
      lesson: item.lesson,
      source: item.source,
      fromAt: item.fromAt,
      toAt: item.toAt,
    })),
    mergedIntervals: intervals.map(([start, end]) => [new Date(start).toISOString(), new Date(end).toISOString()]),
    totalMinutes: intervals.reduce((sum, interval) => sum + minutesBetween(interval), 0),
  };
}

/**
 * 老师的服务抵课凭据只能申请之后一次培训：
 * 不能同一时间授课又用其抵自己的到课，凭据也不能重复使用。
 */
export function applyCredit(store, input) {
  const { assignment, volunteer, lesson, requestedAt } = input;
  if (!assignment || !volunteer || !lesson || !requestedAt) {
    throw badRequest('抵课申请需要 assignment、volunteer、lesson、requestedAt');
  }
  const assignmentRecord = store.get('assignment', assignment);
  if (!assignmentRecord) {
    throw notFound('assignment', assignment);
  }
  if (assignmentRecord.teacher !== volunteer) {
    throw new DomainError('CREDIT_OWNER', '抵课凭据不属于该志愿者');
  }
  if (assignmentRecord.status !== '授课确认') {
    throw new DomainError('CREDIT_NO_PROOF', '只有授课确认的带课凭据可申请抵课');
  }
  const targetLesson = store.get('lesson', lesson);
  if (!targetLesson) {
    throw notFound('lesson', lesson);
  }
  // 先查同一时间冲突：不能同时授课又用其抵自己的到课
  if (
    assignmentRecord.lesson !== lesson &&
    overlaps([toMs(assignmentRecord.fromAt), toMs(assignmentRecord.toAt)], intervalOf(targetLesson))
  ) {
    throw new DomainError(
      'CREDIT_OVERLAP',
      '不能用同一时间的授课凭据抵自己在另一节次的到课',
      { details: { assignment, lesson } },
    );
  }
  if (toMs(targetLesson.startsAt) <= toMs(assignmentRecord.fromAt)) {
    throw new DomainError('CREDIT_NOT_AFTER', '抵课只能申请到凭据之后的一次培训');
  }
  const volunteerRecord = store.get('volunteer', volunteer);
  if (!volunteerRecord || !volunteerRecord.classes.includes(targetLesson.track)) {
    throw new DomainError(
      'CREDIT_UNQUALIFIED',
      `志愿者 ${volunteer} 不具备 ${targetLesson.track} 抵课所需课程资格`,
    );
  }
  const reused = store.find('credit', (item) => item.assignment === assignment);
  if (reused) {
    throw new DomainError('CREDIT_REUSED', `带课凭据 ${assignment} 已用于抵课申请 ${reused.id}`);
  }

  const id = store.nextId('credit');
  return store.insert('credit', {
    id,
    assignment,
    volunteer,
    lesson,
    kind: '抵课申请',
    status: '待确认',
    requestedAt,
  });
}

export function confirmCredit(store, creditId) {
  const credit = store.require('credit', creditId);
  return store.update('credit', creditId, { status: '已确认' });
}
