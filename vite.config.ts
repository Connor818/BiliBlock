import { defineConfig } from 'vite';
import monkey from 'vite-plugin-monkey';

export default defineConfig({
  plugins: [
    monkey({
      entry: 'src/index.ts',
      userscript: {
        name: 'BiliBlock',
        namespace: 'https://github.com/Connor818',
        version: '0.1.0',
        description: '屏蔽B站用户评论、视频',
        author: 'Connor818',
        license: 'MIT',
        match: ['https://*.bilibili.com/*'],
        icon: 'https://www.bilibili.com/favicon.ico',
        grant: 'none',
      },
    }),
  ],
});
