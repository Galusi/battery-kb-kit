import fs from 'node:fs';
import path from 'node:path';
import { defineConfig, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';

function cleanStaticAssetsOnly(): Plugin {
  return {
    name: 'clean-static-assets-only',
    buildStart() {
      const assetsDir = path.resolve(__dirname, '../static/assets');
      if (fs.existsSync(assetsDir)) {
        fs.rmSync(assetsDir, { recursive: true, force: true });
      }
    },
  };
}

export default defineConfig({
  plugins: [react(), cleanStaticAssetsOnly()],
  build: {
    outDir: '../static',
    emptyOutDir: false,
    sourcemap: false,
    chunkSizeWarningLimit: 1800,
    rollupOptions: {
      output: {
        manualChunks: {
          'react-vendor': ['react', 'react-dom'],
          'antd-vendor': ['antd', '@ant-design/icons', '@ant-design/x'],
          'markdown-vendor': ['react-markdown', 'remark-gfm', 'remark-math', 'rehype-katex', 'katex'],
          'vditor-vendor': ['vditor'],
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8765',
      '/kb-asset': 'http://127.0.0.1:8765',
      '/vendor': 'http://127.0.0.1:8765',
      '/mcp': 'http://127.0.0.1:8765',
    },
  },
});
