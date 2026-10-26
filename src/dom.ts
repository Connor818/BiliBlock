import {
  COMMENT_APP,
  COMMENT_REPLY,
  COMMENT_THREAD,
  USER_LINK_ATTR,
  USER_LINK_DOMAIN_FRAGMENT,
  USER_LINK_HREF_MATCH,
  VIDEO_CONTAINERS,
} from './selectors';

/**
 * DOM 工具：Shadow DOM 穿透查找、UID 提取、容器定位、防抖与评论区等待。
 */

/** 防抖：在连续调用时，只执行最后一次 */
export function debounce<T extends (...args: any[]) => void>(fn: T, delay: number): T {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return ((...args: Parameters<T>) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  }) as T;
}

/** 评论区是否已就绪（根组件存在且 Shadow DOM 已挂载） */
function isCommentAppReady(): boolean {
  const bc = document.querySelector(COMMENT_APP);
  return !!(bc && bc.shadowRoot);
}

/**
 * 等待评论区组件就绪（根组件出现且 Shadow DOM 已挂载）。
 * 用 MutationObserver 监听 document（组件出现即返回），
 * 兜底轮询仅覆盖"自定义元素延迟升级"的罕见场景，超时返回 false。
 */
export function waitForComments(timeout = 5000): Promise<boolean> {
  return new Promise((resolve) => {
    let observer: MutationObserver | undefined;
    let timer: ReturnType<typeof setInterval> | undefined;
    let timeoutTimer: ReturnType<typeof setTimeout>;
    let done = false;
    const finish = (ok: boolean) => {
      if (done) return;
      done = true;
      observer?.disconnect();
      clearInterval(timer);
      clearTimeout(timeoutTimer);
      resolve(ok);
    };
    timeoutTimer = setTimeout(() => finish(false), timeout);
    if (isCommentAppReady()) return finish(true);
    observer = new MutationObserver(() => {
      if (isCommentAppReady()) finish(true);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true });
    // 兜底：自定义元素延迟升级时 attachShadow 不触发外层 observer
    timer = setInterval(() => {
      if (isCommentAppReady()) finish(true);
    }, 300);
  });
}

/**
 * 递归搜索所有 Shadow DOM 层，找到所有用户名链接。
 * 单次遍历：一次 querySelectorAll('*') 同时完成"找链接"与"找 shadowRoot"两步，
 * 避免每层两次线性扫描。
 */
export function findAllUserLinks(root: ParentNode): HTMLAnchorElement[] {
  const found: HTMLAnchorElement[] = [];
  for (const el of root.querySelectorAll('*')) {
    if (el.tagName === 'A' && el.getAttribute('href')?.includes(USER_LINK_DOMAIN_FRAGMENT)) {
      found.push(el as HTMLAnchorElement);
    }
    // 递归钻入 shadowRoot，把结果合并进来
    if (el.shadowRoot) {
      found.push(...findAllUserLinks(el.shadowRoot));
    }
  }
  return found;
}

/** 从用户名链接元素中提取 UID */
export function extractUID(linkElement: HTMLAnchorElement): string | null {
  const match = linkElement.href.match(USER_LINK_HREF_MATCH);
  return match ? match[1] : null;
}

/** 收集根节点内页面上所有 UID（去重） */
export function collectPageUids(root: ParentNode): Set<string> {
  const uids = new Set<string>();
  for (const link of findAllUserLinks(root)) {
    const uid = extractUID(link);
    if (uid) uids.add(uid);
  }
  return uids;
}

/** 从已经扫描到的链接集合提取 UID 集合（避免二次扫描） */
export function collectUidsOfLinks(links: HTMLAnchorElement[]): Set<string> {
  const uids = new Set<string>();
  for (const link of links) {
    const uid = extractUID(link);
    if (uid) uids.add(uid);
  }
  return uids;
}

/** 从用户名链接出发，向上穿透 Shadow DOM，找到评论容器 */
export function findCommentContainer(linkElement: HTMLElement): HTMLElement | null {
  let el: HTMLElement | null = linkElement;
  while (el) {
    const root = el.getRootNode() as ShadowRoot;
    el = root.host as HTMLElement | null; // 跳到上一层的宿主元素
    // 优先匹配回复容器：命中回复用户时只删单条回复
    if (el && el.tagName === COMMENT_REPLY) {
      return el;
    }
    // 否则匹配整个评论线程：命中楼主时删除主评论 + 所有回复
    if (el && el.tagName === COMMENT_THREAD) {
      return el;
    }
  }
  return null;
}

export interface VideoContainerMatch {
  el: HTMLElement;
  /** 命中的选择器（供调试/矩阵验证） */
  selector: string;
}

/** 从 UP主链接出发，找到视频卡片的容器元素并返回命中的选择器 */
export function matchVideoContainer(linkElement: HTMLElement): VideoContainerMatch | null {
  for (const { selector, wrap } of VIDEO_CONTAINERS) {
    const container = linkElement.closest(selector);
    if (container) {
      // 某些页面（如搜索页）的包裹元素才是真正的卡片容器
      return {
        el: wrap ? (container.parentElement as HTMLElement) : (container as HTMLElement),
        selector,
      };
    }
  }
  return null;
}

/** 从 UP主链接出发，找到视频卡片的容器元素 */
export function findVideoContainer(linkElement: HTMLElement): HTMLElement | null {
  return matchVideoContainer(linkElement)?.el ?? null;
}

/**
 * 检查一棵子树（或节点自身）中是否有用户链接。
 * 用于 MutationObserver 增量判定：没有用户链接的 DOM 变化直接跳过，不重扫全页。
 */
export function hasUserLink(node: Node): boolean {
  if (node instanceof Element) {
    if (node.tagName === 'A' && node.getAttribute('href')?.includes(USER_LINK_DOMAIN_FRAGMENT)) {
      return true;
    }
    if (node.matches(USER_LINK_ATTR)) return true;
    if (node.querySelector(USER_LINK_ATTR)) return true;
  }
  // 文本节点/其他：直接排除
  return false;
}
