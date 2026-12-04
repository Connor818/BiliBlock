/**
 * 导入/导出文本格式的解析与序列化。
 *
 * 设计约束：
 * - **零模块依赖**（不 import 任何东西），因此可以在 Node 里直接单测；
 * - 纯函数、无 DOM / IndexedDB / localStorage 副作用；
 * - 同一套序列化结果将来可直接用于 WebDAV 云同步（M4）。
 */

/** 与 storage.UidEntry 结构一致（此处独立声明以保持零依赖） */
export interface UidEntry {
  uid: string;
  flags: number;
}

/**
 * 纯 UID 列表（未携带 flags）时使用的默认标记：屏蔽评论 + 屏蔽视频。
 * 注意：本模块刻意保持零依赖，故此处硬编码，需与 src/constants.ts 的
 * FLAG_BLOCK_COMMENT | FLAG_BLOCK_VIDEO 保持一致（1 << 2 | 1 << 3 = 12）。
 */
export const FALLBACK_FLAGS = (1 << 2) | (1 << 3);

/** 导出 JSON 的格式版本（供将来格式演进使用） */
export const PAYLOAD_VERSION = 1;

export type ExportFormat = 'json' | 'csv' | 'uids';
export type ParseFormat = 'json' | 'csv' | 'text';

/** 导出 JSON 的顶层结构（带元信息，便于将来做版本迁移） */
export interface ExportPayload {
  app: 'BiliBlock';
  version: number;
  exportedAt: string;
  count: number;
  entries: UidEntry[];
}

export interface ParseResult {
  entries: UidEntry[];
  /** 无效条目的样本（最多 MAX_INVALID_SAMPLES 条） */
  invalid: string[];
  format: ParseFormat;
}

const UID_PATTERN = /^\d{1,20}$/;
const MAX_FLAGS = 255;
const MAX_INVALID_SAMPLES = 20;
const HEADER_PATTERN = /^(uid|mid|id|用户|用户\s*id)$/i;

function sample(value: unknown): string {
  if (typeof value === 'string') return value.slice(0, 60);
  try {
    return JSON.stringify(value).slice(0, 60);
  } catch {
    return String(value).slice(0, 60);
  }
}

function isValidFlags(value: number): boolean {
  return Number.isFinite(value) && Number.isInteger(value) && value >= 0 && value <= MAX_FLAGS;
}

/** 把任意 JSON 值转成 {uid, flags}，无法识别返回 null */
function toEntry(value: unknown, defaultFlags: number): UidEntry | null {
  if (typeof value === 'number') {
    return Number.isSafeInteger(value) && value > 0
      ? { uid: String(value), flags: defaultFlags }
      : null;
  }
  if (typeof value === 'string') {
    const uid = value.trim();
    return UID_PATTERN.test(uid) ? { uid, flags: defaultFlags } : null;
  }
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    const rawUid = record.uid ?? record.mid ?? record.id;
    const uid =
      typeof rawUid === 'number'
        ? String(rawUid)
        : typeof rawUid === 'string'
          ? rawUid.trim()
          : '';
    if (!UID_PATTERN.test(uid)) return null;
    const rawFlags = record.flags ?? record.flag;
    let flags = defaultFlags;
    if (typeof rawFlags === 'number') flags = Math.trunc(rawFlags);
    else if (typeof rawFlags === 'string' && rawFlags.trim() !== '') {
      flags = Math.trunc(Number(rawFlags));
    }
    return isValidFlags(flags) ? { uid, flags } : null;
  }
  return null;
}

/** 解析 JSON：支持数组、{entries:[...]}、{uids:[...]}、{ "<uid>": flags } 四种形态 */
function parseJsonValue(
  data: unknown,
  defaultFlags: number,
): { entries: UidEntry[]; invalid: string[] } {
  const entries: UidEntry[] = [];
  const invalid: string[] = [];
  const push = (value: unknown) => {
    const entry = toEntry(value, defaultFlags);
    if (entry) entries.push(entry);
    else invalid.push(sample(value));
  };

  if (Array.isArray(data)) {
    data.forEach(push);
    return { entries, invalid };
  }

  if (data !== null && typeof data === 'object') {
    const record = data as Record<string, unknown>;
    if (Array.isArray(record.entries)) {
      record.entries.forEach(push);
      return { entries, invalid };
    }
    if (Array.isArray(record.uids)) {
      record.uids.forEach(push);
      return { entries, invalid };
    }
    // 兼容 { "<uid>": flags } 映射形式
    for (const [key, value] of Object.entries(record)) {
      if (!UID_PATTERN.test(key)) {
        invalid.push(sample(key));
        continue;
      }
      if (value !== null && typeof value === 'object') {
        const entry = toEntry({ uid: key, ...(value as Record<string, unknown>) }, defaultFlags);
        if (entry) entries.push(entry);
        else invalid.push(`${key}: ${sample(value)}`);
        continue;
      }
      if (typeof value === 'boolean') {
        if (value) entries.push({ uid: key, flags: defaultFlags });
        continue;
      }
      if (typeof value === 'number' || typeof value === 'string') {
        const flags =
          typeof value === 'number'
            ? Math.trunc(value)
            : value.trim() === ''
              ? defaultFlags
              : Math.trunc(Number(value));
        if (isValidFlags(flags)) entries.push({ uid: key, flags });
        else invalid.push(`${key}: ${sample(value)}`);
        continue;
      }
      invalid.push(`${key}: ${sample(value)}`);
    }
    return { entries, invalid };
  }

  invalid.push(sample(data));
  return { entries, invalid };
}

function isIgnorableLine(line: string): boolean {
  return line === '' || line.startsWith('#') || line.startsWith('//');
}

/** 解析 CSV / 纯文本：CSV 取前两列（uid, flags），纯文本取行内第一段数字 */
function parseLines(
  text: string,
  defaultFlags: number,
): { entries: UidEntry[]; invalid: string[]; format: 'csv' | 'text' } {
  const lines = text.split(/\r?\n/);
  const format: 'csv' | 'text' = lines.some(
    (line) => !isIgnorableLine(line.trim()) && /[,\t;]/.test(line),
  )
    ? 'csv'
    : 'text';
  const entries: UidEntry[] = [];
  const invalid: string[] = [];

  for (const raw of lines) {
    const line = raw.trim();
    if (isIgnorableLine(line)) continue;

    if (format === 'csv') {
      const columns = line
        .split(/[,\t;]/)
        .map((column) => column.trim().replace(/^["']|["']$/g, ''));
      const uidColumn = columns[0] ?? '';
      if (HEADER_PATTERN.test(uidColumn)) continue; // 跳过表头
      if (!UID_PATTERN.test(uidColumn)) {
        invalid.push(sample(line));
        continue;
      }
      const flagsColumn = columns[1];
      let flags = defaultFlags;
      if (flagsColumn !== undefined && flagsColumn !== '') {
        if (!/^-?\d+$/.test(flagsColumn)) {
          // 非数字的第二列视为备注/昵称列，忽略
          entries.push({ uid: uidColumn, flags });
          continue;
        }
        flags = Math.trunc(Number(flagsColumn));
        if (!isValidFlags(flags)) {
          invalid.push(sample(line));
          continue;
        }
      }
      entries.push({ uid: uidColumn, flags });
      continue;
    }

    // 纯文本：取行内第一段数字作为 UID（容忍 "UID: 12345678"、"12345678 已屏蔽" 等写法）
    const match = line.match(/\d{1,20}/);
    if (!match) {
      invalid.push(sample(line));
      continue;
    }
    entries.push({ uid: match[0], flags: defaultFlags });
  }

  return { entries, invalid, format };
}

/** 同一 UID 出现多次时按位 OR 合并 */
function mergeDuplicateUids(entries: UidEntry[]): UidEntry[] {
  const map = new Map<string, number>();
  for (const { uid, flags } of entries) {
    map.set(uid, (map.get(uid) ?? 0) | flags);
  }
  return Array.from(map, ([uid, flags]) => ({ uid, flags }));
}

/**
 * 解析导入文本。自动识别 JSON / CSV / 纯文本。
 * @param input 文件内容或控制台粘贴的字符串
 * @param options.defaultFlags 未携带 flags 时的默认标记（默认屏蔽评论 + 视频）
 */
export function parseEntries(
  input: string,
  options: { defaultFlags?: number } = {},
): ParseResult {
  const defaultFlags = options.defaultFlags ?? FALLBACK_FLAGS;
  const text = input.replace(/^\uFEFF/, '').trim();
  if (text === '') return { entries: [], invalid: [], format: 'text' };

  if (text.startsWith('{') || text.startsWith('[')) {
    try {
      const data = JSON.parse(text) as unknown;
      const parsed = parseJsonValue(data, defaultFlags);
      return {
        entries: mergeDuplicateUids(parsed.entries),
        invalid: parsed.invalid.slice(0, MAX_INVALID_SAMPLES),
        format: 'json',
      };
    } catch {
      // 以 { 或 [ 开头却解析失败：视为损坏的 JSON，不做猜测性降级解析
      return { entries: [], invalid: [sample(text)], format: 'json' };
    }
  }

  const parsed = parseLines(text, defaultFlags);
  return {
    entries: mergeDuplicateUids(parsed.entries),
    invalid: parsed.invalid.slice(0, MAX_INVALID_SAMPLES),
    format: parsed.format,
  };
}

/** 生成导出 JSON 的顶层结构 */
export function makePayload(entries: UidEntry[], now: number = Date.now()): ExportPayload {
  return {
    app: 'BiliBlock',
    version: PAYLOAD_VERSION,
    exportedAt: new Date(now).toISOString(),
    count: entries.length,
    entries,
  };
}

/**
 * 序列化为文本。
 * - json：带元信息的对象（默认 pretty 2 空格）
 * - csv：`uid,flags` 两列，含表头
 * - uids：每行一个 UID
 */
export function serialize(
  entries: UidEntry[],
  format: ExportFormat,
  options: { pretty?: boolean; now?: number } = {},
): string {
  const { pretty = true, now = Date.now() } = options;
  if (format === 'csv') {
    return ['uid,flags', ...entries.map((entry) => `${entry.uid},${entry.flags}`)].join('\n');
  }
  if (format === 'uids') {
    return entries.map((entry) => entry.uid).join('\n');
  }
  return JSON.stringify(makePayload(entries, now), null, pretty ? 2 : 0);
}

/** 生成导出文件名，如 BiliBlock-20261023-192400.json */
export function fileNameFor(format: ExportFormat, now: Date = new Date()): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  const stamp =
    `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}` +
    `-${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  const ext = format === 'json' ? 'json' : format === 'csv' ? 'csv' : 'txt';
  return `BiliBlock-${stamp}.${ext}`;
}
