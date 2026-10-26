/**
 * 会话级共享状态（单一数据源）：日志和未来 UI 都从这里读取。
 */

export interface LastBlockResult {
  comments: number;
  videos: number;
  fromMonitor: number;
}

export interface MonitorChecks {
  checked: number;
  hit: number;
}

/** 统计信息：脚本运行期间各模块的屏蔽结果 */
export const sessionState = {
  lastBlockResult: { comments: 0, videos: 0, fromMonitor: 0 } as LastBlockResult,
  monitorChecks: { checked: 0, hit: 0 } as MonitorChecks,
  /** 当前页面所有 UID */
  pageUids: new Set<string>(),
};

/** 卸载锁：为 true 时所有入口函数直接 return */
export const state = {
  uninstalled: false,
};

/** 重置会话统计（重置数据 / 卸载时调用） */
export function resetSessionState(): void {
  sessionState.lastBlockResult = { comments: 0, videos: 0, fromMonitor: 0 };
  sessionState.monitorChecks = { checked: 0, hit: 0 };
  sessionState.pageUids.clear();
}
