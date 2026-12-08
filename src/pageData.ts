import { apiBus } from './apiBus';
import { loggers } from './logger';

/**
 * 页面数据捕获：部分页面（如热门页、排行榜）的卡片里没有用户链接，
 * UID 只存在于接口返回的数据中。这里通过拦截 fetch / XHR 响应，
 * 建立 bvid → 作者 mid 的映射，供扫描时按视频卡片反查作者。
 */

/** bvid → 作者 mid */
const _bvidToMid = new Map<string, string>();

/** 需要解析的接口 URL 片段 */
const INSPECT_PATTERNS = [
  '/x/web-interface/popular',
  '/x/web-interface/ranking',
  '/x/web-interface/newlist',
  '/x/web-interface/region',
  '/x/web-interface/dynamic/region',
];

/** 未捕获到数据时，主动补拉的冷却时间（毫秒） */
const ENSURE_COOLDOWN_MS = 60_000;

/** localStorage 持久化配置 */
const STORAGE_KEY = 'BiliBlock_bvidMap';
const MAX_ENTRIES = 1000; // 最多保存 1000 条（约 30 KB）
const MAX_MEMORY_ENTRIES = 2000; // 内存中最多保留 2000 条（超出丢弃最早的）
const TTL_MS = 7 * 24 * 3600 * 1000; // 7 天
const WRITE_THROTTLE_MS = 5000; // 写入节流

let _capturing = false;
let _onDataChange: (() => void) | null = null;
let _writeTimer: ReturnType<typeof setTimeout> | null = null;
let _dirty = false;
let _origFetch: typeof window.fetch | null = null;
let _origXhrOpen: typeof XMLHttpRequest.prototype.open | null = null;
let _origXhrSend: typeof XMLHttpRequest.prototype.send | null = null;
let _lastEnsureAt = 0;

function shouldInspect(url: string): boolean {
  return INSPECT_PATTERNS.some((pattern) => url.includes(pattern));
}

// 启动时同步恢复上次的映射，首屏扫描即可命中
loadPersisted();

/** 注册"映射有更新"的回调（调用方做防抖） */
export function setDataChangeHandler(fn: (() => void) | null): void {
  _onDataChange = fn;
}

/** 从 localStorage 同步读回映射（启动时调用，保证首屏扫描就有数据） */
function loadPersisted(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return;
    const data = JSON.parse(raw) as { t?: unknown; entries?: unknown };
    const savedAt = typeof data.t === 'number' ? data.t : 0;
    if (!savedAt || Date.now() - savedAt > TTL_MS) return;
    if (!Array.isArray(data.entries)) return;
    for (const item of data.entries) {
      if (!Array.isArray(item)) continue;
      const [bvid, mid] = item as unknown[];
      if (typeof bvid === 'string' && typeof mid === 'string') {
        _bvidToMid.set(bvid, mid);
      }
    }
    if (_bvidToMid.size > 0) {
      loggers.core.debug(`已从缓存恢复 bvid→mid 映射 ${_bvidToMid.size} 条`);
    }
  } catch {
    // 解析失败/隐私模式等情况忽略
  }
}

/** 写入 localStorage（节流，避免滚动时频繁序列化） */
function persistNow(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const entries = Array.from(_bvidToMid.entries());
    const trimmed =
      entries.length > MAX_ENTRIES ? entries.slice(entries.length - MAX_ENTRIES) : entries;
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ t: Date.now(), entries: trimmed }));
  } catch {
    // 配额不足等情况下忽略
  }
}

function schedulePersist(): void {
  _dirty = true;
  if (_writeTimer) return;
  _writeTimer = setTimeout(() => {
    _writeTimer = null;
    if (!_dirty) return;
    _dirty = false;
    persistNow();
  }, WRITE_THROTTLE_MS);
}

/** 内存映射过大时丢弃最早的记录（Map 插入顺序即时间顺序） */
function trimMemory(): void {
  const excess = _bvidToMid.size - MAX_MEMORY_ENTRIES;
  if (excess <= 0) return;
  let removed = 0;
  for (const key of _bvidToMid.keys()) {
    if (removed >= excess) break;
    _bvidToMid.delete(key);
    removed++;
  }
}

/** 递归扫描响应 JSON，收集 bvid → owner.mid */
export function ingestPageData(payload: unknown): void {
  let added = false;
  const walk = (node: unknown): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const record = node as Record<string, unknown>;
    const bvid = record.bvid;
    const owner = record.owner as Record<string, unknown> | undefined;
    const mid = owner?.mid;
    if (typeof bvid === 'string' && (typeof mid === 'number' || typeof mid === 'string')) {
      const midStr = String(mid);
      if (_bvidToMid.get(bvid) !== midStr) {
        _bvidToMid.set(bvid, midStr);
        added = true;
      }
    }
    for (const value of Object.values(record)) walk(value);
  };
  walk(payload);
  if (!added) return;
  trimMemory();
  schedulePersist();
  _onDataChange?.();
}

/** 按 bvid 查询作者 mid */
export function lookupMidByBvid(bvid: string): string | null {
  return _bvidToMid.get(bvid) ?? null;
}

/** 当前已捕获的映射条数（调试用） */
export function getBvidMapSize(): number {
  return _bvidToMid.size;
}

/** 启动接口捕获（patch fetch / XHR，调用后需 stop 恢复） */
export function startPageDataCapture(): void {
  if (_capturing || typeof window === 'undefined') return;
  _capturing = true;

  // fetch 拦截
  if (typeof window.fetch === 'function') {
    _origFetch = window.fetch;
    const originalFetch = _origFetch;
    window.fetch = function (
      input: RequestInfo | URL,
      init?: RequestInit,
    ): Promise<Response> {
      const promise = originalFetch.call(window, input, init);
      try {
        const url =
          typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
        if (shouldInspect(url)) {
          promise.then(
            (response) => {
              response
                .clone()
                .json()
                .then(ingestPageData)
                .catch(() => {});
            },
            () => {},
          );
        }
      } catch {
        // 捕获失败不影响页面请求
      }
      return promise;
    } as typeof window.fetch;
  }

  // XHR 拦截
  if (typeof XMLHttpRequest !== 'undefined') {
    const prototype = XMLHttpRequest.prototype;
    _origXhrOpen = prototype.open;
    _origXhrSend = prototype.send;

    prototype.open = function (
      this: XMLHttpRequest,
      ...args: Parameters<typeof prototype.open>
    ): void {
      try {
        (this as unknown as { __bbUrl?: string }).__bbUrl = String(args[1]);
      } catch {
        // 忽略
      }
      return _origXhrOpen!.apply(this, args);
    } as typeof prototype.open;

    prototype.send = function (
      this: XMLHttpRequest,
      ...args: Parameters<typeof prototype.send>
    ): void {
      try {
        const url = (this as unknown as { __bbUrl?: string }).__bbUrl ?? '';
        if (shouldInspect(url)) {
          this.addEventListener('load', () => {
            try {
              ingestPageData(JSON.parse(this.responseText) as unknown);
            } catch {
              // 非 JSON 响应忽略
            }
          });
        }
      } catch {
        // 忽略
      }
      return _origXhrSend!.apply(this, args);
    } as typeof prototype.send;
  }

  loggers.core.debug('已启动页面数据捕获');
}

/** 恢复原生 fetch / XHR（卸载时调用） */
export function stopPageDataCapture(): void {
  if (!_capturing) return;
  _capturing = false;
  if (_origFetch) {
    window.fetch = _origFetch;
    _origFetch = null;
  }
  if (_origXhrOpen && _origXhrSend) {
    XMLHttpRequest.prototype.open = _origXhrOpen;
    XMLHttpRequest.prototype.send = _origXhrSend;
    _origXhrOpen = null;
    _origXhrSend = null;
  }
}

/**
 * 页面可能在脚本加载前就已请求过列表数据，此时映射为空。
 * 这里主动拉一页热门列表补齐（带冷却，避免频繁请求）。
 */
export async function ensurePopularData(options: { force?: boolean } = {}): Promise<void> {
  if (!options.force && _bvidToMid.size > 0) return;
  const now = Date.now();
  if (now - _lastEnsureAt < ENSURE_COOLDOWN_MS) return;
  _lastEnsureAt = now;
  try {
    const data = await apiBus.fetch(
      'https://api.bilibili.com/x/web-interface/popular?ps=50&pn=1',
      { credentials: 'include' },
    );
    ingestPageData(data);
    if (_bvidToMid.size > 0) {
      loggers.core.info(`已补齐热门列表映射 ${_bvidToMid.size} 条`);
    }
  } catch (err) {
    loggers.core.debug('主动拉取热门列表失败', err);
  }
}
