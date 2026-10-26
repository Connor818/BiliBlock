# 页面覆盖矩阵（实测清单）

B 站前端改版频繁，本文件用于逐页实测与排查。

> 约定：本文件是**实测工作清单**；某页面验证通过后，把结论同步到
> [README.md](../README.md) 的「页面覆盖矩阵」表格，本表保留待测/排查记录。

## 验证方法（推荐）

1. 安装 `pnpm dev` 的 server 版脚本（或构建版）。
2. 在对应页面按 F12 打开控制台，执行：

   ```js
   BiliBlock.debugPageCoverage()
   ```

   它会报告当前页面的用户链接数、各视频卡片/列表容器选择器的命中数量。
3. 把结果粘贴到下方表格的「实测」列，选择器失效时修改 `src/selectors.ts`。
4. 对单个 UID 排查用：

   ```js
   BiliBlock.debugInspect('12345678')  // flags、链接数、命中的容器选择器
   ```

## 页面矩阵

| 页面 | 卡片选择器 | 列表容器（Observer） | 实测结果 |
|---|---|---|---|
| 首页 `www.bilibili.com` | `.bili-feed-card` | `.recommended-container_floor-aside` | 待实测 |
| 搜索页 `search.bilibili.com` | `.bili-video-card`（取父级） | `.video-list.row` | 待实测 |
| 视频页 `www.bilibili.com/video/BV*` | `.video-page-card-small` | `.recommend-list-v1` | 待实测 |
| 稍后再看/列表播放页 | `.recommend-video-card` | `.recommend-list-container` | 待实测 |
| 热门页 `/v/popular` | `.video-card` | —— | 待实测 |
| 排行榜 `/v/popular/rank/all` | `.video-card` | —— | 待实测 |
| 评论区（各页面） | `bili-comments` → `bili-comment-thread-renderer` / `bili-comment-reply-renderer` | 组件 ShadowRoot | 待实测 |

## 打勾记录

测试人：____________ 测试日期：____________

- [ ] 首页：屏蔽视频卡片
- [ ] 首页：屏蔽评论
- [ ] 搜索页：屏蔽视频卡片
- [ ] 视频页：侧边推荐屏蔽
- [ ] 视频页：评论区屏蔽
- [ ] 热门页：屏蔽视频卡片
- [ ] 排行榜：屏蔽视频卡片
- [ ] 稍后再看：屏蔽视频卡片
