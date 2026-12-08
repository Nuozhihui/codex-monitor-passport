import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
export default defineConfig({
  root: 'frontend', plugins: [react()],
  build: { outDir: '../dist', emptyOutDir: true, chunkSizeWarningLimit: 6000,
    rollupOptions: { output: { manualChunks(id) {
      if (id.includes('monaco-editor')) return 'monaco';
      if (id.includes('echarts') || id.includes('zrender')) return 'charts';
      if (id.includes('antd') || id.includes('@ant-design') || id.includes('@rc-component')) return 'antd';
    } } }
  },
  server: { proxy: { '/api': 'http://127.0.0.1:3210', '/ws': { target: 'ws://127.0.0.1:3210', ws: true } } }
});
