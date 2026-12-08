import { apiBus } from './apiBus';
import {
  FLAG_BLOCK_COMMENT,
  FLAG_BLOCK_VIDEO,
  FLAG_MONITOR,
  FLAG_WHITELIST,
  MONITOR_MAX_PAGES,
} from './constants';
import { disconnectObservers, observePage } from './core';
import { closeDB, deleteDatabase } from './db';
import { debugInspect, debugPageCoverage, getPageBlockedStats } from './debug';
import { isDebugEnabled, loggers, setDebug } from './logger';
import { clearMonitorState, processMonitor } from './monitor';
import { ensurePopularData, startPageDataCapture, stopPageDataCapture } from './pageData';
import {
  clearPageCache,
  getPageCache,
  getUidFlagsAsync,
  invalidateCache,
  refreshPageCache,
  refreshUids,
} from './pageCache';
import { rescanPage } from './rescan';
import { resetSessionState, sessionState, state } from './state';
import { exportData, importData, importDataFromFile } from './transfer';
import { getButtonAction, initBlockButton, setButtonAction } from './ui/button';
import { startPassiveScanner, stopPassiveScanner } from './watcher';
import {
  addUid,
  clearFollowCacheStore,
  clearLocalStorage,
  clearUidStore,
  removeUid,
} from './storage';

/** 清空所有数据：IndexedDB（仅清空记录不删库）、localStorage、内存缓存，脚本继续正常运行 */
export async function resetData(): Promise<void> {
  await clearUidStore();
  await clearFollowCacheStore();
  clearLocalStorage();
  clearPageCache();
  clearMonitorState();
  resetSessionState();
  loggers.core.info('数据已重置（数据库已清空，脚本继续运行）');
}

/**
 * 彻底卸载：删除数据库、清空 localStorage、断开 Observer、设置全局锁。
 * 调用后脚本停摆，用户应刷新页面并删除脚本。
 */
export async function uninstall(): Promise<void> {
  // 1. 关闭现有连接
  closeDB();
  // 2. 删除数据库
  await deleteDatabase();
  // 3. 停止定时扫描并断开所有 Observer
  stopPassiveScanner();
  disconnectObservers();
  stopPageDataCapture();
  // 4. 清空 localStorage
  clearLocalStorage();
  // 5. 清空内存
  clearPageCache();
  clearMonitorState();
  resetSessionState();
  // 6. 设置卸载锁（最后一步）
  state.uninstalled = true;
  loggers.core.info('BiliBlock 已完全卸载。请刷新页面或移除 Tampermonkey 脚本。');
}

/* ========== 调试开关 ========== */
interface BiliBlockDebug {
  addUid: typeof addUid;
  removeUid: typeof removeUid;
  /** 直接查 IndexedDB 读取某 UID 的标记位（替代旧的缓存版 getUidFlags） */
  getUidFlagsAsync: typeof getUidFlagsAsync;
  /** 统计当前页面下被屏蔽的用户数 */
  getPageBlockedStats: typeof getPageBlockedStats;
  refreshPageCache: typeof refreshPageCache;
  refreshUids: typeof refreshUids;
  invalidateCache: typeof invalidateCache;
  apiBus: typeof apiBus;
  resetData: typeof resetData;
  uninstall: typeof uninstall;
  FLAG_BLOCK_COMMENT: number;
  FLAG_BLOCK_VIDEO: number;
  FLAG_WHITELIST: number;
  FLAG_MONITOR: number;
  MONITOR_MAX_PAGES: number;
  readonly sessionState: typeof sessionState;
  readonly pageCache: Map<string, number>;
  readonly debugEnabled: boolean;
  setDebug: typeof setDebug;
  debugInspect: typeof debugInspect;
  debugPageCoverage: typeof debugPageCoverage;
  setButtonAction: typeof setButtonAction;
  getButtonAction: typeof getButtonAction;
  exportData: typeof exportData;
  importData: typeof importData;
  importDataFromFile: typeof importDataFromFile;
}

declare global {
  interface Window {
    BiliBlock?: BiliBlockDebug;
  }
}

window.BiliBlock = {
  addUid,
  removeUid,
  getUidFlagsAsync,
  getPageBlockedStats,
  refreshPageCache,
  refreshUids,
  invalidateCache,
  apiBus,
  resetData,
  uninstall,
  FLAG_BLOCK_COMMENT,
  FLAG_BLOCK_VIDEO,
  FLAG_WHITELIST,
  FLAG_MONITOR,
  MONITOR_MAX_PAGES,
  get sessionState() {
    return sessionState;
  },
  get pageCache() {
    return getPageCache();
  },
  get debugEnabled() {
    return isDebugEnabled();
  },
  setDebug,
  debugInspect,
  debugPageCoverage,
  setButtonAction,
  getButtonAction,
  exportData,
  importData,
  importDataFromFile,
};

/* ========== 入口 ========== */
(function entry() {
  if (window.top !== window.self) return;
  loggers.core.info('脚本已加载');
  initBlockButton();
  startPageDataCapture(); // 捕获列表接口数据（热门页卡片无用户链接时需要）
  observePage(); // document + Shadow DOM 监听
  startPassiveScanner(); // 5 秒定时兜底扫描
  void rescanPage(); // 首屏扫描（命中缓存里的映射即可立即生效）
  void ensurePopularData({ force: true }); // 后台刷新映射，拿到后会自动补扫
  void processMonitor();
})();
