<p align="center">
  <img src="public/icon-192.png" width="96" alt="Icono de Acuanic">
</p>

<h1 align="center">Acuanic</h1>

<p align="center">
  <strong>Tu música, ordenada:</strong> reproduce tus canciones y corrige sus metadatos, portadas y letras.
</p>

<p align="center">
  <a href="../../releases/latest/download/acuanic.apk"><b>⬇ Descargar APK (Android)</b></a>
  ·
  <a href="#qué-puedes-hacer">Funciones</a>
  ·
  <a href="#instalar-en-android">Instalación</a>
  ·
  <a href="#privacidad">Privacidad</a>
  ·
  <a href="docs/DESARROLLO.md">Desarrollo</a>
</p>

<p align="center">
  <img src="https://img.shields.io/badge/plataforma-Android%207%2B-3DDC84?style=flat-square" alt="Android 7 o superior">
  <img src="https://img.shields.io/badge/cuenta-no%20requerida-blue?style=flat-square" alt="Sin cuentas">
  <img src="https://img.shields.io/badge/publicidad-ninguna-success?style=flat-square" alt="Sin publicidad">
  <img src="https://img.shields.io/badge/enfoque-local%20first-purple?style=flat-square" alt="Local first">
</p>

<br>

| Biblioteca | Reproductor | Ajustes y temas |
| :---: | :---: | :---: |
| <img src="docs/img/biblioteca.png" width="240" alt="Lista de canciones"> | <img src="docs/img/reproductor.png" width="240" alt="Vista de reproducción"> | <img src="docs/img/ajustes.png" width="240" alt="Ajustes y temas"> |

> **Nota:** Acuanic no ofrece ni descarga música; trabaja exclusivamente con los archivos que ya tienes en tu dispositivo.

---

## Qué puedes hacer

| Área | Funciones |
| :--- | :--- |
| **Escuchar** | Biblioteca por canciones, artistas y álbumes, playlists, cola, aleatorio, repetición y ecualizador. |
| **Ordenar** | Edición de título, artista, álbum, año, género, pista y portada (individual o por lotes). |
| **Completar** | Búsqueda en internet de metadatos, portadas o letras faltantes. |
| **Letras** | Visualización durante la reproducción y sincronización manual. |
| **Limpiar** | Detección de duplicados y renombrado de archivos. |
| **Personalizar** | Cinco temas de color. |

### Compatibilidad de formatos

| Estado | Formatos |
| :--- | :--- |
| **Soportados** | MP3, M4A (AAC), FLAC, OGG (Vorbis / Opus) |
| **No admitidos** | WAV, WMA, M4A sin pérdida (ALAC) |

---

## Instalar en Android

**Requisitos:** Android 7 o superior.

1. Desde el teléfono, pulsa **Descargar APK (Android)**.
2. Abre el archivo y permite instalar aplicaciones desde tu navegador si Android lo solicita.
3. Abre **Acuanic** y activa **Acceso a todos los archivos** (necesario para leer y editar tu biblioteca).
4. Por defecto busca en `Music`. Puedes cambiar la carpeta desde **Ajustes (⚙)**.

---

## Antes de usarla

> [!WARNING]
> **Modificación directa de archivos:** guardar, renombrar y eliminar alteran tus archivos originales. Haz una copia de seguridad antes de cambios masivos.

- **Papelera interna:** los archivos eliminados se mueven a la carpeta oculta `.acuanic-papelera` dentro de tu carpeta de música.
- **Limitaciones en Android:** no hay controles en la notificación y la reproducción en segundo plano puede interrumpirse.

---

## Privacidad

- Sin cuentas, publicidad ni telemetría.
- Tus archivos **no se suben** a ningún servidor.
- Solo al iniciar una búsqueda se envían el título y el artista a **LRCLIB**, **MusicBrainz**, **Cover Art Archive** o **iTunes**.
- Consulta los términos completos en **Ajustes (⚙)** dentro de la app.

---

## Ayuda y errores

¿Encontraste un fallo? [Abre una incidencia](../../issues) indicando:
- Modelo de teléfono
- Versión de Android
- Formato del archivo afectado

## Para desarrolladores

Consulta cómo compilar el proyecto y su arquitectura en la [guía de desarrollo](docs/DESARROLLO.md).
