import {
  FLAG_BLOCK_COMMENT,
  FLAG_BLOCK_VIDEO,
  FLAG_MONITOR,
  FLAG_WHITELIST,
  LS_PREFIX,
} from '../constants';
import {
  extractUID,
  findAllUserLinks,
  findCommentContainer,
  matchVideoContainer,
} from '../dom';
import { loggers } from '../logger';
import { addUid } from '../storage';
import { USER_LINK_DOMAIN_FRAGMENT } from '../selectors';

export type ButtonAction = 'block' | 'monitor' | 'whitelist';

const LS_BUTTON_ACTION = `${LS_PREFIX}_buttonAction`;
const DEFAULT_ACTION: ButtonAction = 'block';
const LABELS: Record<ButtonAction, string> = {
  block: '已屏蔽',
  monitor: '已加入监控',
  whitelist: '已加入白名单',
};
const BUTTON_TEXT: Record<ButtonAction, string> = {
  block: '屏蔽',
  monitor: '监控',
  whitelist: '白名单',
};

const GAP = 6; // 按钮与容器边缘的间距（px）
const BTN_W = 56; // 按钮固定宽度（px），用于定位对齐

let host: HTMLDivElement | null = null;
let buttonEl: HTMLButtonElement | null = null;
let toastEl: HTMLDivElement | null = null;
let current: { uid: string; anchor: HTMLElement } | null = null;
let toastTimer: ReturnType<typeof setTimeout> | undefined;
let initDone = false;

/** 读取按钮当前动作（屏蔽/监控/白名单），持久化于 localStorage */
export function getButtonAction(): ButtonAction {
  const stored = localStorage.getItem(LS_BUTTON_ACTION);
  return stored === 'monitor' || stored === 'whitelist' ? stored : DEFAULT_ACTION;
}

/** 切换按钮动作（为 M5 设置面板预留的配置入口） */
export function setButtonAction(action: ButtonAction): void {
  localStorage.setItem(LS_BUTTON_ACTION, action);
  if (buttonEl) {
    buttonEl.textContent = BUTTON_TEXT[action];
    buttonEl.title = `点击将当前用户加入${LABELS[action]}池`;
  }
  loggers.core.info(`按钮动作已切换为: ${LABELS[action]}`);
}

/** 判断路径中的节点是否是 B 站用户链接 */
function isUserLinkNode(node: EventTarget): node is HTMLAnchorElement {
  if (!(node instanceof Element)) return false;
  return (
    node.tagName === 'A' && (node.getAttribute('href') ?? '').includes(USER_LINK_DOMAIN_FRAGMENT)
  );
}

function createHost(): void {
  host = document.createElement('div');
  host.id = 'bilibili-block-button-host';
  // Shadow DOM 隔离样式，避免被 B 站 CSS 影响（反之亦然）
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      :host {
        position: fixed;
        z-index: 9999999;
        pointer-events: none;
      }
      button {
        pointer-events: auto;
        position: absolute;
        top: 0;
        left: 0;
        width: ${BTN_W}px;
        height: 28px;
        border: 1px solid #fb7299;
        border-radius: 14px;
        background: rgba(251, 114, 153, 0.92);
        color: #fff;
        font-size: 12px;
        line-height: 26px;
        text-align: center;
        cursor: pointer;
        user-select: none;
        padding: 0;
        box-shadow: 0 1px 6px rgba(0, 0, 0, 0.25);
      }
      button:hover { background: #fb7299; }
      .toast {
        position: fixed;
        left: 50%;
        bottom: 80px;
        transform: translateX(-50%);
        max-width: 70vw;
        padding: 6px 14px;
        background: rgba(0, 0, 0, 0.78);
        color: #fff;
        border-radius: 16px;
        font-size: 13px;
        opacity: 0;
        transition: opacity 0.2s;
        pointer-events: none;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
      }
      .toast.show { opacity: 1; }
    </style>
    <button type="button" title="点击将当前用户加入屏蔽池"></button>
    <div class="toast"></div>
  `;
  buttonEl = root.querySelector('button');
  toastEl = root.querySelector('.toast');
  buttonEl!.addEventListener('click', () => void onClick());
  (document.body ?? document.documentElement).appendChild(host);
  host.style.display = 'none';
}

/** 把按钮定位到锚点容器右上角（视口内自动收边） */
function positionHost(anchor: HTMLElement): void {
  if (!host) return;
  const rect = anchor.getBoundingClientRect();
  const left = Math.max(4, Math.min(rect.right - BTN_W - GAP, window.innerWidth - BTN_W - 4));
  const top = Math.max(4, rect.top + GAP);
  host.style.left = `${left}px`;
  host.style.top = `${top}px`;
}

function showButton(uid: string, anchor: HTMLElement): void {
  if (!host) return;
  if (current && current.uid === uid) {
    // 同一用户/同一容器：只刷新位置，不重复处理
    positionHost(anchor);
    return;
  }
  current = { uid, anchor };
  const action = getButtonAction();
  if (buttonEl) {
    buttonEl.textContent = BUTTON_TEXT[action];
    buttonEl.title = `点击将当前用户加入${LABELS[action]}池`;
  }
  positionHost(anchor);
  host.style.display = '';
}

function hideButton(): void {
  if (!host) return;
  if (host.style.display !== 'none') {
    host.style.display = 'none';
  }
  current = null;
}

function showToast(text: string): void {
  if (!toastEl) return;
  toastEl.textContent = text;
  toastEl.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl?.classList.remove('show'), 1800);
}

/** 从 DOM 中移除某 UID 对应的所有评论/视频容器 */
function removeUserElement(uid: string): void {
  for (const link of findAllUserLinks(document)) {
    if (extractUID(link) !== uid) continue;
    const cc = findCommentContainer(link);
    if (cc && cc.isConnected) cc.remove();
    const vc = matchVideoContainer(link)?.el ?? null;
    if (vc && vc.isConnected) vc.remove();
  }
}

/** 点击：按当前动作把用户加入对应池子，并立即从页面移除 */
async function onClick(): Promise<void> {
  if (!current) return;
  const { uid } = current;
  const action = getButtonAction();
  const flags =
    action === 'monitor'
      ? FLAG_MONITOR
      : action === 'whitelist'
        ? FLAG_WHITELIST
        : FLAG_BLOCK_COMMENT | FLAG_BLOCK_VIDEO;
  try {
    await addUid(uid, flags, 'add');
  } catch (err) {
    loggers.core.error('按钮操作失败', err);
    showToast('操作失败：IndexedDB 不可用');
    return;
  }
  removeUserElement(uid);
  showToast(`${LABELS[action]} 用户 ${uid}`);
  hideButton();
}

function onPointerOver(e: PointerEvent): void {
  // 悬停在按钮本体上：保持显示
  if (host && e.composedPath().includes(host)) return;
  const path = e.composedPath();
  const link = path.find(isUserLinkNode);
  if (!link) {
    hideButton();
    return;
  }
  const uid = extractUID(link);
  const comment = findCommentContainer(link);
  const video = matchVideoContainer(link)?.el ?? null;
  // 仅当 hover 目标位于评论容器或视频卡片上时显示按钮
  const anchor = comment ?? video;
  if (!uid || !anchor || !anchor.isConnected) {
    hideButton();
    return;
  }
  showButton(uid, anchor);
}

/** 页面滚动时跟随容器重定位（容器被移除则隐藏） */
function onScroll(): void {
  if (current && current.anchor.isConnected) {
    const anchor = current.anchor;
    requestAnimationFrame(() => positionHost(anchor));
  } else {
    hideButton();
  }
}

/** 初始化：创建单例按钮并挂全局事件（事件委托，零每节点监听） */
export function initBlockButton(): void {
  if (initDone) return;
  initDone = true;
  createHost();
  // pointerover 是 composed 事件，capture + composedPath 可穿透所有 Shadow DOM 层
  document.addEventListener('pointerover', onPointerOver, { capture: true });
  document.addEventListener('scroll', onScroll, { capture: true, passive: true });
  loggers.core.info('悬浮屏蔽按钮已就绪（动作: ' + LABELS[getButtonAction()] + '）');
}
