# Web de Acuanic

Página de presentación (Vite + Tailwind + Lucide).

```bash
cd web
npm install
npm run dev      # http://localhost:5318
npm run build    # sale en web/dist
```

## Publicarla en GitHub Pages
1. En el repositorio: **Settings > Pages > Source: GitHub Actions**.
2. Sube los cambios a `main`. El flujo `.github/workflows/web.yml` la publica en
   `https://TU_USUARIO.github.io/acuanic/`.

Los enlaces de descarga se completan solos con el nombre del repositorio. Si la alojas fuera de GitHub,
crea `web/.env.local` con `VITE_REPO=usuario/acuanic`.

Las capturas están en `public/img/`.
