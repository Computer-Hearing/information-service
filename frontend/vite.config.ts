import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// npm run dev  — страница разработки (index.html -> src/dev.tsx), запросы
//                к PortalService проксируются на бэкенд из PORTAL_API.
// npm run build — один файл dist/editor.js со всем кодом, React и стилями.
//                Его загружает основной фронт и вызывает mount().
const API_TARGET = process.env.PORTAL_API ?? 'http://localhost:8080';

export default defineConfig(({ command }) => ({
  plugins: [react()],

  // В режиме библиотеки Vite не подставляет process.env.NODE_ENV сам,
  // а React по нему выбирает production-сборку.
  define:
    command === 'build' ? { 'process.env.NODE_ENV': JSON.stringify('production') } : {},

  server: {
    proxy: {
      '/portal.v1.PortalService': {
        target: API_TARGET,
        changeOrigin: true,
      },
    },
  },

  // npm run preview раздаёт editor.js для локальной проверки. Разрешаем
  // загрузку с любого адреса: файл встраивают в другой сайт.
  preview: {
    cors: true,
  },

  build: {
    lib: {
      entry: 'src/index.tsx',
      formats: ['es'],
      fileName: () => 'editor.js',
    },
    copyPublicDir: false,
    rolldownOptions: {
      output: {
        codeSplitting: false,
        minify: true,
      },
    },
  },
}));
