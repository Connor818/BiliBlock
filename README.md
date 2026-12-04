# BiliBlock（B站用户屏蔽）

通过监听用户 UID 精准删除对应 DOM，屏蔽 B 站用户评论与视频的用户脚本，基于
[vite-plugin-monkey](https://github.com/lisonge/vite-plugin-monkey) 开发。

## 功能

- 按 UID 屏蔽评论（含 Shadow DOM 穿透，可删除单条回复或整个评论线程）
- 按 UID 屏蔽视频卡片（支持首页/搜索页/热门页/视频页/稍后再看等页面结构）
- 悬浮屏蔽按钮：鼠标悬停在评论区域或视频卡片上时出现，点击即可把该用户加入屏蔽池（动作可在「屏蔽/监控/白名单」间切换，`BiliBlock.setButtonAction`）
- 白名单：与屏蔽互斥，优先于屏蔽
- 监控（Monitor）：对标记为监控对象的用户，自动屏蔽其关注者；每轮限流检查（默认 10 人），检查记录持久化 24h 内不重复查询
- 屏蔽记录持久化到 IndexedDB；评论区/视频列表变化时由 MutationObserver 增量触发重新屏蔽
- 所有 B 站 API 请求经限速队列串行发出，降低风控风险
- 调试 API：`window.BiliBlock`（含页面覆盖矩阵诊断 `debugPageCoverage()`、单 UID 排查 `debugInspect()`）

## 开发进度

- [x] M0 性能与健壮性：扫描遍历降为 1 次、Observer 增量判定、评论等待 Observer 化、选择器集中、IndexedDB 失败降级、缓存失效 API
- [x] M1 核心屏蔽打磨：页面覆盖矩阵文档 + `debugInspect/debugPageCoverage` 诊断、热门页选择器（见 `docs/page-coverage.md`，选择器需在真实页面实测确认）
- [x] M2 Monitor 优化：每轮检查上限、检查记录持久化（24h TTL）、API 间隔可配置
- [x] M3 悬浮屏蔽按钮：单例浮动按钮（原生 + Shadow DOM），hover 评论/卡片出现，点击入屏蔽池
- [x] 数据批量导入/导出：JSON / CSV / 纯 UID 文本，merge / replace / skip 三种模式（`transfer.ts`、`transferFormat.ts`）
- [ ] M4 WebDAV 云同步（Backlog，可复用导出的 JSON 结构）
- [ ] M5 设置面板（Backlog，UI 方案届时再定，原生优先）

## 开发

```shell
pnpm install
pnpm dev       # 启动 dev server，脚本变化自动重载，并自动打开安装地址
```

`pnpm dev` 启动后浏览器会打开 `http://localhost:5173` 的安装页，点击安装到 Tampermonkey 等脚本管理器即可；之后修改代码会以 `server:BiliBlock.user.js` 热更新。

## 构建

```shell
pnpm build     # tsc 类型检查 + vite build，产出 dist/BiliBlock.user.js
pnpm preview   # 本地预览构建产物
```

把 `dist/BiliBlock.user.js` 拖入 Tampermonkey（或打开 `dist/BiliBlock.user.js` 的本地地址）即可安装。

## 页面覆盖矩阵

各页面的实际适配情况。**已实测确认的页面记录在此表**；待实测项与验证方法见
[docs/page-coverage.md](docs/page-coverage.md)（改版排查时的原始清单）。

| 页面 | 视频卡片选择器 | 列表容器（Observer） | 状态 |
|---|---|---|---|
| 首页 `www.bilibili.com` | `.bili-feed-card` | `.recommended-container_floor-aside` | 待实测 |
| 搜索页 `search.bilibili.com` | `.bili-video-card`（取父级） | `.video-list.row` | 待实测 |
| 视频页 `/video/BV*` | `.video-page-card-small` | `.recommend-list-v1` | 待实测 |
| 稍后再看/列表播放页 | `.recommend-video-card` | `.recommend-list-container` | 待实测 |
| 热门页 `/v/popular` | `.video-card` | —— | 待实测 |
| 排行榜 `/v/popular/rank/all` | `.video-card` | —— | 待实测 |
| 评论区（各页面） | `bili-comments` → `bili-comment-thread-renderer` | 组件 ShadowRoot | 待实测 |

实测方法：在对应页面控制台执行 `BiliBlock.debugPageCoverage()`，把命中结果填入上表；
选择器失效时修改 `src/selectors.ts` 后重测。

## 数据导入/导出

控制台的 `BiliBlock.exportData` / `BiliBlock.importData` 支持**批量**导出与导入屏蔽池
（uid + 标记位），用于备份、换浏览器/换设备迁移，以及批量添加。

### 导出

```js
await BiliBlock.exportData()                    // 默认：下载 JSON 文件，同时返回文本
await BiliBlock.exportData({ format: 'csv' })   // CSV（Excel 可直接打开）
await BiliBlock.exportData({ format: 'uids' })  // 纯 UID 列表，每行一个
await BiliBlock.exportData({ download: false }) // 只返回字符串，不下载
```

JSON 结构（带元信息，便于将来做版本迁移 / WebDAV 同步）：

```json
{
  "app": "BiliBlock",
  "version": 1,
  "exportedAt": "2026-12-04T07:00:00.000Z",
  "count": 3,
  "entries": [
    { "uid": "12345678", "flags": 12 },
    { "uid": "23456789", "flags": 4 }
  ]
}
```

`flags` 为位掩码：`1` 白名单（位 0）、`2` 监控（位 1）、`4` 屏蔽评论（位 2）、`8` 屏蔽视频（位 3）；可用 `|` 组合，如 `3` = 白名单+监控、`12` = 屏蔽评论+视频。
监控的「已检查关注列表」缓存属于派生数据，不参与导出。

> 项目尚未正式投入使用：位掩码调整**不做历史数据迁移**，数据库版本固定为 1、不引入升级逻辑。
> 若浏览器里残留了旧版本数据库（版本号更高，IndexedDB 不允许降级打开），脚本会自动删除并
> 重建一次（等价于清空旧名单），重新添加或导入即可。

### 导入

自动识别 **JSON / CSV / 纯 UID 文本**，默认 `merge` 模式（与已有标记按位合并）：

```js
// 纯 UID 文本（每行一个，支持 # 注释、前后缀；默认标记为「屏蔽评论+视频」）
await BiliBlock.importData('12345678\n23456789')

// CSV：uid,flags（4 = 屏蔽评论，3 = 白名单+监控，12 = 评论+视频）
await BiliBlock.importData('uid,flags\n12345678,4\n23456789,3')

// JSON（导出文件或 { uids: [...] } / { "<uid>": flags } 等形态均可）
await BiliBlock.importData(jsonText)

// 弹出文件选择框导入（最省事）
await BiliBlock.importDataFromFile()
```

导入模式（`{ mode }`）：

| 模式 | 行为 |
|---|---|
| `merge`（默认） | 已存在的 UID 与导入标记按位合并，缺失的新增 |
| `replace` | **先清空整个屏蔽池**再写入（空文件/解析不出有效条目时不会清空；若所有条目 `flags` 均为 0 则等同于清空） |
| `skip` | 已存在的 UID 跳过，只新增缺失的 |

返回值示例：`{ mode: 'merge', parsed: 2, added: 1, updated: 1, skipped: 0, invalid: 0, invalidSamples: [] }`。

其他行为：

- 未携带 `flags` 的条目默认使用「屏蔽评论 + 屏蔽视频」；`flags: 0` 的条目会被跳过；
- 导入时同样执行互斥规则：同时带屏蔽位与白名单位时，**屏蔽优先**（丢弃白名单位）；
- CSV 第二列不是数字时（如备注/昵称）视为备注列忽略；以 `{` / `[` 开头但无法解析的 JSON 会被整体判为无效，不会猜测性导入；
- 单次最多导入 20000 条，重复 UID 自动按位合并；
- 导入默认会立即重扫当前页面（`{ rescan: false }` 可关闭）；
- `replace` 模式只会影响屏蔽池数据，**已从页面移除的评论/视频需刷新页面才会恢复**；
- 空输入（空文件 / 全为无效行）不会清空任何已有数据，可放心先试跑一次导入。

## 项目结构

```
src/
├── index.ts          # 入口：启动、window.BiliBlock 调试 API、resetData/uninstall
├── constants.ts      # 位掩码标记、日志级别、默认参数、存储键名等常量
├── state.ts          # 会话状态（统计信息、卸载锁）
├── logger.ts         # 分模块日志（级别存 localStorage）
├── selectors.ts      # B 站页面选择器（改版时只需改这里）
├── dom.ts            # Shadow DOM 穿透、UID 提取、容器定位、防抖/等待工具
├── storage.ts        # IndexedDB 存储（uids + followCache）+ 页面缓存 + 批量读取/写入
├── apiBus.ts         # B站 API 限速串行请求队列
├── monitor.ts        # 监控对象关注者自动屏蔽（持久化去重、每轮限流）
├── core.ts           # 核心屏蔽逻辑 + MutationObserver（增量判定）
├── debug.ts          # 诊断工具（debugInspect / debugPageCoverage）
├── transferFormat.ts # 导入/导出格式解析与序列化（零依赖纯函数，可单测）
├── transfer.ts       # 导出下载 / 导入（文件、文本、模式、导入后重扫）
└── ui/
    └── button.ts     # 悬浮屏蔽按钮（单例 + Shadow DOM，事件委托）
docs/
└── page-coverage.md  # 页面覆盖矩阵（选择器实测记录）
```

## 控制台调试

在 B 站任意页面按 F12 打开控制台：

```js
// 开启调试日志（刷新后仍生效）
BiliBlock.setDebug(true)

// 屏蔽指定用户的评论和视频（uid 为数字字符串）
BiliBlock.addUid('12345678', BiliBlock.FLAG_BLOCK_COMMENT | BiliBlock.FLAG_BLOCK_VIDEO)

// 只屏蔽评论
BiliBlock.addUid('12345678', BiliBlock.FLAG_BLOCK_COMMENT)

// 加入白名单（与屏蔽互斥）
BiliBlock.addUid('12345678', BiliBlock.FLAG_WHITELIST)

// 监控某用户：其关注者会被自动屏蔽
BiliBlock.addUid('12345678', BiliBlock.FLAG_MONITOR)

// 移除某个标记
BiliBlock.removeUid('12345678', BiliBlock.FLAG_BLOCK_COMMENT)

// 移除全部标记
BiliBlock.removeUid('12345678')

// 悬浮按钮动作切换：屏蔽 / 监控 / 白名单
BiliBlock.setButtonAction('monitor')

// 诊断：当前页面各选择器命中情况（页面改版排查必用）
BiliBlock.debugPageCoverage()

// 诊断：某个 UID 在页面的匹配情况（flags/容器命中）
BiliBlock.debugInspect('12345678')

// 批量导出 / 导入屏蔽池（详见「数据导入/导出」）
await BiliBlock.exportData()
await BiliBlock.importDataFromFile()

// 强制刷新缓存（云同步/多标签页改动后调用）
BiliBlock.refreshUids(['12345678'])
BiliBlock.invalidateCache(['12345678'])

// 查看当前页面统计与缓存
BiliBlock.sessionState
BiliBlock.pageCache

// 清空数据（脚本继续运行）
BiliBlock.resetData()

// 彻底卸载（删除数据库，设置卸载锁）
BiliBlock.uninstall()
```

## 元信息

用户脚本头（`// ==UserScript==`）由 vite.config.ts 中的 `userscript` 配置生成，修改
`vite.config.ts` 即可调整名称、版本、匹配规则等。
