import { readRecords } from '../records.mjs';
import { DomainError, badRequest, notFound } from './errors.mjs';

const KINDS = [
  'lesson',
  'volunteer',
  'entry',
  'proof',
  'assignment',
  'credit',
  'adjustment',
  'completion',
];

const ID_PREFIX = {
  lesson: 'CL',
  volunteer: 'VO',
  entry: 'EN',
  proof: 'PF',
  assignment: 'AS',
  credit: 'CR',
  adjustment: 'AD',
  completion: 'CP',
};

/**
 * 内存存储。来源资料（六类 JSON）以原样事实写入；
 * 后端产生的决定（体验段调整、结业结论）各自留痕，不覆盖来源事实。
 */
export class Store {
  #data = new Map(KINDS.map((kind) => [kind, new Map()]));
  #seq = new Map(KINDS.map((kind) => [kind, 0]));

  static async fromFixtures() {
    const store = new Store();
    for (const kind of ['lesson', 'volunteer', 'entry', 'proof', 'assignment', 'credit']) {
      const records = await readRecords(kind);
      for (const record of records) {
        store.put(kind, record);
      }
    }
    return store;
  }

  put(kind, record) {
    if (!this.#data.has(kind)) {
      throw new DomainError('BAD_KIND', `未知资料类型：${kind}`);
    }
    if (!record || typeof record.id !== 'string' || record.id.length === 0) {
      throw badRequest('记录必须带字符串 id');
    }
    this.#data.get(kind).set(record.id, { ...record });
    return this.get(kind, record.id);
  }

  insert(kind, record) {
    if (this.#data.get(kind).has(record.id)) {
      throw new DomainError('DUPLICATE_ID', `${kind} 编号已存在：${record.id}`);
    }
    return this.put(kind, record);
  }

  update(kind, id, patch) {
    const current = this.require(kind, id);
    return this.put(kind, { ...current, ...patch, id: current.id });
  }

  get(kind, id) {
    const record = this.#data.get(kind).get(id);
    return record ? { ...record } : undefined;
  }

  require(kind, id) {
    const record = this.get(kind, id);
    if (!record) {
      throw notFound(kind, id);
    }
    return record;
  }

  list(kind) {
    return [...this.#data.get(kind).values()].map((record) => ({ ...record }));
  }

  find(kind, predicate) {
    return this.list(kind).find(predicate);
  }

  filter(kind, predicate) {
    return this.list(kind).filter(predicate);
  }

  nextId(kind) {
    const next = (this.#seq.get(kind) ?? 0) + 1;
    this.#seq.set(kind, next);
    return `${ID_PREFIX[kind]}-${next}`;
  }
}
