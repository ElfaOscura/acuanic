import { defineConfig, loadEnv } from 'vite';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  // Dónde está la API: carpeta del proyecto servida por Apache de Laragon.
  const target = new URL(env.API_TARGET || 'http://localhost/acuanic');

  return {
    base: './', // rutas relativas: necesario dentro de Tauri/Capacitor
    plugins: [tailwindcss()],
    server: {
      port: 5173,
      strictPort: true, // Tauri espera un puerto fijo
      proxy: {
        '/api': {
          target: target.origin,
          changeOrigin: true,
          rewrite: (path) => target.pathname.replace(/\/$/, '') + path,
        },
      },
      watch: { ignored: ['**/music/**', '**/storage/**'] },
    },
  };
});
