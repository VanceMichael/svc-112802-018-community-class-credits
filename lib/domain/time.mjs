/**
 * 时间区间工具。所有比较一律转毫秒，保留资料自带的偏移语义。
 */

export function toMs(value) {
  if (value === null || value === undefined) {
    return Number.NaN;
  }
  if (value instanceof Date) {
    return value.getTime();
  }
  const ms = Date.parse(value);
  if (Number.isNaN(ms)) {
    throw new TypeError(`无法解析的时间值：${String(value)}`);
  }
  return ms;
}

export function intervalOf({ startsAt, endsAt }) {
  return [toMs(startsAt), toMs(endsAt)];
}

/** 两个区间是否在时间轴上相交（端点相接不算相交）。 */
export function overlaps([s1, e1], [s2, e2]) {
  return s1 < e2 && s2 < e1;
}

/** outer 是否完整包含 inner。 */
export function covers(outer, inner) {
  return outer[0] <= inner[0] && inner[1] <= outer[1];
}

/** 合并相交或相接的区间，返回合并后的区间数组。 */
export function mergeIntervals(intervals) {
  const sorted = intervals
    .map(([start, end]) => [start, end])
    .sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const interval of sorted) {
    const last = merged[merged.length - 1];
    if (last && interval[0] <= last[1]) {
      last[1] = Math.max(last[1], interval[1]);
    } else {
      merged.push([...interval]);
    }
  }
  return merged;
}

export function minutesBetween([start, end]) {
  return Math.round((end - start) / 60000);
}
