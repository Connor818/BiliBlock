# BiliBlock

屏蔽 B 站指定用户的评论与视频的用户脚本（Tampermonkey / Violentmonkey / 脚本猫）。

## 功能

- 按 UID 屏蔽评论：可删掉用户的主评论，也可只删其下的单条回复
- 按 UID 屏蔽视频卡片：首页、搜索页、热门页、视频页、稍后再看等页面
- 悬浮按钮：鼠标停在评论或视频卡片上时出现，点一下就把该用户加入屏蔽池
- 白名单与监控：白名单不屏蔽；被监控用户的关注者会被自动屏蔽
- 数据保存在本地浏览器（IndexedDB），支持批量导入 / 导出

## 安装

1. 先安装用户脚本管理器：[Tampermonkey](https://www.tampermonkey.net/)
2. 打开下面的地址安装脚本：

```
https://github.com/Connor818/BiliBlock/releases/latest/download/BiliBlock.user.js
```

安装后会自动检查更新（默认每 24 小时一次）。

## 使用

### 悬浮按钮

鼠标移到评论区或视频卡片上，右上角会出现按钮，点击即可把该用户加入屏蔽池。
按钮的动作（屏蔽 / 监控 / 白名单）可以在控制台切换：

```js
BiliBlock.setButtonAction('monitor')
```

### 控制台命令

在 B 站页面按 F12 打开控制台：

```js
// 屏蔽该用户的评论和视频
BiliBlock.addUid('12345678', BiliBlock.FLAG_BLOCK_COMMENT | BiliBlock.FLAG_BLOCK_VIDEO)

// 只屏蔽评论 / 加入白名单 / 加入监控
BiliBlock.addUid('12345678', BiliBlock.FLAG_BLOCK_COMMENT)
BiliBlock.addUid('12345678', BiliBlock.FLAG_WHITELIST)
BiliBlock.addUid('12345678', BiliBlock.FLAG_MONITOR)

// 移除某个标记 / 移除全部标记
BiliBlock.removeUid('12345678', BiliBlock.FLAG_BLOCK_COMMENT)
BiliBlock.removeUid('12345678')

// 批量导出 / 导入屏蔽池
await BiliBlock.exportData()
await BiliBlock.importDataFromFile()

// 屏蔽失效时诊断页面结构
BiliBlock.debugPageCoverage()
BiliBlock.debugInspect('12345678')

// 查某用户的标记位（直接查数据库）/ 统计本页被屏蔽的用户数
await BiliBlock.getUidFlagsAsync('12345678')
BiliBlock.getPageBlockedStats()
```

标记位：`1` 白名单、`2` 监控、`4` 屏蔽评论、`8` 屏蔽视频（可用 `|` 组合）。

## 开发

```bash
pnpm install
pnpm dev      # 打开 http://localhost:5173 安装 server:BiliBlock，保存代码自动刷新
pnpm build    # 构建，产出 dist/BiliBlock.user.js
```

B 站页面结构变化时，修改 `src/selectors.ts` 即可。

## License

MIT
