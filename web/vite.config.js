import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';

// Rutas relativas: la web funciona igual en la raíz de un dominio que en usuario.github.io/acuanic/
export default defineConfig({ base: './', plugins: [tailwindcss()], server: { port: 5318 } });
