/**
 * 深度 Shadow DOM 监听。
 *
 * document 级 MutationObserver 看不到 shadow root 内部的变化（评论展开、
 * 加载更多回复等都在嵌套 shadow root 里），这里为每个发现的 shadow root
 * 单独挂 observer，并在新增元素出现时递归补挂（覆盖嵌套层级）。
 */

const _observedRoots = new WeakSet<ShadowRoot>();
let _observers: MutationObserver[] = [];
let _onChange: (() => void) | null = null;

/** 注册"shadow DOM 有内容变化"的回调（由调用方做防抖） */
export function setShadowChangeHandler(fn: (() => void) | null): void {
  _onChange = fn;
}

function observeElement(el: Element): void {
  const shadowRoot = el.shadowRoot;
  if (!shadowRoot || _observedRoots.has(shadowRoot)) return;
  _observedRoots.add(shadowRoot);

  const observer = new MutationObserver((mutations) => {
    let changed = false;
    for (const m of mutations) {
      if (m.type !== 'childList') continue;
      for (const node of m.addedNodes) {
        if (!(node instanceof Element)) continue;
        changed = true;
        // 新增元素本身可能带 shadow root（嵌套层级），递归补挂
        observeShadowRoots(node);
      }
    }
    if (changed) _onChange?.();
  });
  observer.observe(shadowRoot, { childList: true, subtree: true });
  _observers.push(observer);

  // 递归处理 shadow 内已有的嵌套 shadow root
  observeShadowRoots(shadowRoot);
}

/** 为 root（含 root 自身）下所有带 shadow root 的元素挂载 observer */
export function observeShadowRoots(root: ParentNode = document): void {
  if (root instanceof Element) observeElement(root);
  for (const el of root.querySelectorAll('*')) {
    observeElement(el);
  }
}

/** 断开全部 shadow observer（卸载时调用） */
export function disconnectShadowObservers(): void {
  for (const observer of _observers) observer.disconnect();
  _observers = [];
}
