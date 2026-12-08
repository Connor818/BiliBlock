import { loggers } from './logger';
import { ensurePopularData } from './pageData';
import { rescanPage } from './rescan';
import { observeShadowRoots } from './shadowObserver';
import { state } from './state';

/** 定时兜底扫描间隔（毫秒） */
const SCAN_INTERVAL_MS = 5000;

let _timer: ReturnType<typeof setInterval> | null = null;
let _scanning = false;

async function scanOnce(): Promise<void> {
  if (state.uninstalled || _scanning) return;
  if (typeof document !== 'undefined' && document.hidden) return; // 隐藏标签页跳过
  _scanning = true;
  try {
    // 顺便补挂新增 / 替换出来的 shadow root
    observeShadowRoots(document);
    // 热门页等卡片没有用户链接，需要接口数据里的 bvid→mid 映射
    await ensurePopularData();
    await rescanPage();
  } catch (err) {
    loggers.core.warn('定时扫描失败', err);
  } finally {
    _scanning = false;
  }
}

/** 启动定时扫描：作为事件监听的兜底，保证任何遗漏场景最终都能补上 */
export function startPassiveScanner(): void {
  if (_timer) return;
  _timer = setInterval(() => void scanOnce(), SCAN_INTERVAL_MS);
  document.addEventListener('visibilitychange', onVisibilityChange, { passive: true });
  loggers.core.info(`已启动定时扫描（${SCAN_INTERVAL_MS / 1000} 秒）`);
}

/** 停止定时扫描（卸载时调用） */
export function stopPassiveScanner(): void {
  if (_timer) {
    clearInterval(_timer);
    _timer = null;
  }
  document.removeEventListener('visibilitychange', onVisibilityChange);
  _scanning = false;
}

/** 标签页从后台切回前台时立即补扫一次 */
function onVisibilityChange(): void {
  if (!document.hidden) void scanOnce();
}
