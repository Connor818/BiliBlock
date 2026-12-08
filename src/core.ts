import { debounce, hasUserLink } from './dom';
import { loggers } from './logger';
import { processMonitor } from './monitor';
import { setDataChangeHandler } from './pageData';
import { rescanPage } from './rescan';
import {
  disconnectShadowObservers,
  observeShadowRoots,
  setShadowChangeHandler,
} from './shadowObserver';

let _docObserver: MutationObserver | null = null;
let _scanPending = false;

/** 汇总短时间内的多次变更，防抖后只扫一次 */
const flushScan = debounce(() => {
  if (!_scanPending) return;
  _scanPending = false;
  loggers.core.debug('页面内容变化，重新扫描');
  void rescanPage();
  void processMonitor();
}, 400);

function scheduleScan(): void {
  _scanPending = true;
  flushScan();
}

/** 新增节点里是否可能出现用户（用户链接，或带 shadow root 的宿主） */
function shouldScan(mutations: MutationRecord[]): boolean {
  for (const m of mutations) {
    if (m.type !== 'childList') continue;
    for (const node of m.addedNodes) {
      if (hasUserLink(node)) return true;
      if (node instanceof Element && node.shadowRoot) return true;
    }
  }
  return false;
}

/**
 * 启动页面监听：
 * 1) document 级 observer：负责轻 DOM 的新增内容；
 * 2) 所有 shadow root（含嵌套）的 observer：负责评论展开、加载更多回复等；
 * 3) 任一来源触发都走同一个防抖重扫，避免重复扫描。
 */
export function observePage(): void {
  if (_docObserver) _docObserver.disconnect();
  _docObserver = new MutationObserver((mutations) => {
    if (!shouldScan(mutations)) return;
    // 新增节点上可能带 shadow root，先补挂 observer 再安排扫描
    for (const m of mutations) {
      if (m.type !== 'childList') continue;
      for (const node of m.addedNodes) {
        if (node instanceof Element) observeShadowRoots(node);
      }
    }
    scheduleScan();
  });
  _docObserver.observe(document.documentElement, { childList: true, subtree: true });

  setShadowChangeHandler(scheduleScan);
  // 接口数据（bvid→mid 映射）更新时立刻补扫，无需等定时器
  setDataChangeHandler(scheduleScan);
  observeShadowRoots(document);
  loggers.core.info('已启动页面监听（document + Shadow DOM）');
}

/** 断开所有 Observer（卸载时调用） */
export function disconnectObservers(): void {
  if (_docObserver) {
    _docObserver.disconnect();
    _docObserver = null;
  }
  setShadowChangeHandler(null);
  setDataChangeHandler(null);
  disconnectShadowObservers();
}
