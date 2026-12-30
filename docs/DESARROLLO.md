# Acuanic: guía para desarrolladores

Organizador, editor y reproductor de audio. Frontend en JavaScript (ES Modules) + Tailwind 4 + Vite;
API PHP solo para desarrollo local.

**Formatos** (reproducir y editar datos, portada y letra): MP3, M4A (AAC), FLAC y OGG (Vorbis u Opus: `.ogg`, `.oga`, `.opus`).
No se admiten WAV, WMA ni M4A sin pérdida (ALAC).

## Arranque

Requisitos: Node 22+, PHP 8.1+ con `mbstring`. No hace falta ffmpeg ni Composer.

```bash
npm install
npm run demo     # datos simulados, sin PHP (nada se guarda en disco)
npm run dev      # contra la API PHP
```

### Con Laragon
1. Copia el proyecto a `C:\laragon\www\acuanic` y arranca Apache.
2. Pon canciones **de prueba (copias)** en `music/`, o apunta a otra carpeta creando `api/lib/config.local.php`:
   ```php
   <?php return ['music_root' => 'D:/MusicaPruebas'];
   ```
3. `npm run dev` y abre http://localhost:5173

Si usas otra ruta o un host virtual, copia `.env.example` a `.env.local` y ajusta `API_TARGET`.

Sin Apache: `php -S 127.0.0.1:8000` en la carpeta del proyecto y `API_TARGET=http://127.0.0.1:8000`.
En ese caso no se aplican los `.htaccess`: úsalo solo en tu equipo.

## Estructura

```
acuanic/
├─ index.html              maquetado (tabla + panel / lista + pantalla completa)
├─ vite.config.js          proxy /api, rutas relativas, puerto fijo
├─ public/                icono y portada por defecto
├─ android/               proyecto Android (Capacitor)
├─ .github/workflows/     compilación del APK
├─ src/
│  ├─ main.js              une las piezas
│  ├─ styles.css           tema y componentes Tailwind
│  ├─ services/
│  │  ├─ fileAdapter.js    CONTRATO + selección de plataforma
│  │  └─ adapters/         libraryAdapter.js (común), phpAdapter.js, capacitorAdapter.js, mockAdapter.js
│  ├─ ui/                  library.js, browse.js, editor.js, player.js, playlists.js, nowplaying.js, dom.js
│  └─ utils/lrc.js
├─ src/native/            formats.js e id3.js: leen y escriben las etiquetas (PHP y Android)
├─ api/                    solo desarrollo, no se empaqueta
│  ├─ files.php            listar, leer trozos, guardar, renombrar, papelera
│  ├─ stream.php, playlists.php
│  └─ lib/                 config y seguridad de rutas
├─ music/                  raíz de música por defecto
└─ storage/                playlists y papelera
```

## Migrar a .exe / .apk

La UI solo usa `fileAdapter.js`. Hay que escribir un adaptador nuevo con los mismos métodos
(`scanLibrary`, `readTags`, `saveTags`, `getCoverUrl`, `getAudioUrl`), registrarlo en `loaders`
y portar a código nativo lo que hoy hace PHP. La tabla de equivalencias está en `fileAdapter.js`.

**Tauri (escritorio)**
```bash
npm i -D @tauri-apps/cli && npx tauri init
# devUrl: http://localhost:5173   frontendDist: ../dist
```
En `tauri.conf.json` pon `dragDropEnabled: false` en la ventana; si no, el drag & drop de portadas
no llega a la página. Para `convertFileSrc` hay que habilitar el protocolo `asset` con su alcance.

**Android (ya preparado)**: ver la sección siguiente.

## APK de Android desde GitHub

El APK no usa PHP: `native/formats.js` lee y escribe las etiquetas, y
`android/.../AcuanicFilesPlugin.java` accede a los archivos. La carpeta se elige en Ajustes (por defecto `Music`).

### 1. Subir el proyecto
Crea en GitHub un repositorio **público** y vacío llamado `acuanic`. En la carpeta del proyecto:
```bash
git init
git add .
git commit -m "Acuanic 1.1"
git branch -M main
git remote add origin https://github.com/TU_USUARIO/acuanic.git
git push -u origin main
```
`.gitignore` ya excluye tu música de `music/`, `config.local.php` y las claves. Revisa `git status` antes del commit.

### 2. Generar y publicar el APK
```bash
git tag v1.0.0
git push origin v1.0.0
```
En la pestaña **Actions** se ve la compilación. Al terminar en verde, el APK aparece en **Releases**.
Cada versión nueva: otra etiqueta (`v1.0.1`, ...).

### 3. Enlace de descarga
```
https://github.com/TU_USUARIO/acuanic/releases/latest/download/acuanic.apk
```
Para mostrarlo en la portada del repositorio, pega esto arriba en el README:
```markdown
## Descargar
[**⬇ Descargar Acuanic para Android**](https://github.com/TU_USUARIO/acuanic/releases/latest/download/acuanic.apk)
```

### 4. Firma propia (hazlo antes de compartirlo)
Sin ella, cada compilación se firma con una clave de prueba distinta y para actualizar hay que desinstalar.
```bash
keytool -genkeypair -v -keystore acuanic.jks -alias acuanic -keyalg RSA -keysize 2048 -validity 10000
```
Usa la misma contraseña para el almacén y la clave. Convierte el archivo a Base64 (PowerShell):
```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("acuanic.jks")) | Set-Clipboard
```
En GitHub: **Settings > Secrets and variables > Actions**, crea `KEYSTORE_BASE64` y `KEYSTORE_PASSWORD`.
Guarda `acuanic.jks` y la contraseña en lugar seguro y no los subas al repositorio.

### Instalar en el teléfono
Abre el enlace, permite "instalar apps desconocidas" para el navegador y, al abrir Acuanic, activa
"Acceso a todos los archivos".

### Limitaciones en Android
- Sin controles en la notificación; la reproducción en segundo plano puede cortarse según el teléfono.
- Google Play restringe el permiso de acceso a todos los archivos: este APK está pensado para descarga directa.

## Ajustes y consultas externas

El engranaje abre temas, términos (`src/legal/terms.html`) y la opción de usar iTunes. Las consultas se
guardan en memoria, se reintentan ante 429/503 y respetan el límite de cada servicio. Las condiciones de
Apple limitan el uso de sus portadas a promocionar su tienda: valora desactivar iTunes si distribuyes la app.

## Comportamiento a conocer

- El audio nunca se recodifica: solo cambian las etiquetas, y los datos que la app no edita se conservan.
- MP3: se reescribe como **ID3v2.3** y se elimina la ID3v1 final (sus datos se migran si era la única).
- M4A: átomos `ilst`. FLAC y OGG: comentarios Vorbis; la portada va como bloque PICTURE.
- "Quitar" portada elimina las imágenes incrustadas. Reemplazar cambia la que se muestra.
- La letra se guarda dentro del archivo (USLT, `©lyr` o `LYRICS`). No se escriben archivos `.lrc`.
- El archivo nuevo se arma en un temporal y solo al final sustituye al original.

## Playlists y vista de reproducción

- Las playlists se guardan en `storage/playlists.json` (no tocan las canciones). Referencian cada canción por su
  ruta: si mueves o renombras un archivo, hay que volver a añadirlo.
- La vista de reproducción se abre pulsando la canción en la barra inferior. Al pulsar la portada o
  "Letra" se pasa al modo lectura. Con marcas LRC la línea actual se resalta y se puede saltar a ella.
- El fondo reacciona a la canción (`ui/visualizer.js`, Web Audio). El botón "Animación" lo activa o
  desactiva; empieza apagado si el sistema pide reducir el movimiento.
- Al empaquetar: con `convertFileSrc` el audio es de otro origen; hará falta `crossOrigin="anonymous"`
  y cabeceras CORS, o el visualizador dejará el audio en silencio. Probar también la reproducción en
  segundo plano en Android.

## Navegación y modos

- El menú (lateral en móvil) lleva a Toda la biblioteca, Playlists, Artistas y Álbumes (`ui/browse.js`).
- Los álbumes se agrupan por nombre: dos discos distintos con el mismo título aparecen juntos.
- En la vista de reproducción un solo botón alterna: repetir todo, repetir esta canción y aleatorio.
  Siguiente y anterior siguen funcionando con "repetir esta canción".

## Selección y acciones

| Acción | Ratón | Táctil |
|---|---|---|
| Seleccionar | un clic (uno o varios) | mantener pulsado y luego tocar |
| Reproducir | doble clic | botón de la carátula |
| Editar | menú contextual o botón "Editar" | un toque |
| Menú contextual | clic derecho | mantener pulsado un álbum, artista o playlist |

Teclado: `Supr` eliminar, `Ctrl+A` todo, `Esc` cancelar.
"Eliminar" mueve el archivo y su `.lrc` a `storage/trash/` (se puede cambiar con `trash_dir`). Para recuperar
un archivo, devuélvelo a la carpeta de música y vuelve a escanear.

## Herramientas

- **Buscar en internet** (editor o menú contextual), en dos búsquedas separadas: «Buscar letra» consulta LRCLIB;
  «Datos y portada» consulta iTunes Search y MusicBrainz + Cover Art Archive (`services/onlineMetadata.js`). Si un catálogo falla, usa el otro. Rellena el editor; nada se guarda solo.
- **Editar en lote** y **Renombrar archivos** ("Artista - Título", conserva la extensión y nunca sobrescribe).
- **Duplicados:** mismo título y artista. No compara el audio.
- **Cola**, **reanudar** la última canción, **sincronizar letra** a mano, **ecualizador** de 5 bandas y
  **fundido** de salida y entrada (no superpone dos canciones).

## Pendiente para después del MVP
Virtualizar la lista en bibliotecas muy grandes, escaneo por lotes con progreso, edición múltiple,
editor de tiempos LRC.

## Web de presentación
La carpeta `web/` es un proyecto aparte (`cd web && npm install && npm run dev`). Para publicarla en GitHub Pages, mira [web/README.md](../web/README.md).
