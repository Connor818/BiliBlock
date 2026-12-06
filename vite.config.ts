import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import monkey from 'vite-plugin-monkey';

// 构建时从 package.json 读取版本号，保证脚本头 @version 与发布版本一致
const pkg = JSON.parse(
  readFileSync(new URL('./package.json', import.meta.url), 'utf8'),
) as { version: string };

/** GitHub Release 资产地址（latest 指向最新正式 Release） */
const RELEASE_BASE = 'https://github.com/Connor818/BiliBlock/releases/latest/download';

export default defineConfig({
  plugins: [
    monkey({
      entry: 'src/index.ts',
      build: {
        // 固定产物名，必须与 Release 资产名一致
        fileName: 'BiliBlock.user.js',
        // 额外产出 BiliBlock.meta.js（只含脚本头），查更新时只下载这个小文件
        metaFileName: true,
      },
      userscript: {
        name: 'BiliBlock',
        namespace: 'https://github.com/Connor818',
        version: pkg.version,
        description: '屏蔽B站用户评论、视频',
        author: 'Connor818',
        license: 'MIT',
        match: ['https://*.bilibili.com/*'],
        icon: 'https://www.bilibili.com/favicon.ico',
        grant: 'none',
        // 油猴自动更新：先取 meta.js 比较版本，有更新再下载完整脚本
        updateURL: `${RELEASE_BASE}/BiliBlock.meta.js`,
        downloadURL: `${RELEASE_BASE}/BiliBlock.user.js`,
      },
    }),
  ],
});
