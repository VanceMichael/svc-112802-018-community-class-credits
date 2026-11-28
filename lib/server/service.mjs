import { applyCredit, confirmCredit, evaluateLesson, recordProof } from '../domain/completion.mjs';
import { createLesson, resolveAtStart, roster, submitEntry } from '../domain/schedule.mjs';
import {
  acceptAssignment,
  confirmAdjustment,
  confirmTeaching,
  convertSegmentToTrial,
  reportTemporaryLeave,
  reassignLesson,
} from '../domain/staffing.mjs';
import { communityView, studentView, volunteerView } from '../domain/views.mjs';

/**
 * 领域服务门面：HTTP 层只做参数解析与状态码映射，规则全部在 domain 内。
 */
export function createService(store) {
  return {
    store,
    // 社区提交计划班、当日体验及合规补课
    createLesson: (input) => createLesson(store, input),
    submitEntry: (input) => submitEntry(store, input),
    resolveLesson: (lessonId) => resolveAtStart(store, lessonId),
    roster: (lessonId) => roster(store, lessonId),

    // 志愿队确认带课、代课与调整
    acceptAssignment: (input) => acceptAssignment(store, input),
    reportLeave: (input) => reportTemporaryLeave(store, input),
    confirmTeaching: (input) => confirmTeaching(store, input),
    convertToTrial: (input) => convertSegmentToTrial(store, input),
    confirmAdjustment: (id, confirmedAt) => confirmAdjustment(store, id, confirmedAt),
    reassignLesson: (lessonId, patch) => reassignLesson(store, lessonId, patch),

    // 课后签认、结业与抵课
    recordProof: (input) => recordProof(store, input),
    evaluate: (lessonId, person, evaluatedAt) => evaluateLesson(store, lessonId, person, evaluatedAt),
    applyCredit: (input) => applyCredit(store, input),
    confirmCredit: (id) => confirmCredit(store, id),

    // 查询视图
    student: (person) => studentView(store, person),
    volunteer: (volunteerId) => volunteerView(store, volunteerId),
    community: (lessonId) => communityView(store, lessonId),
  };
}
