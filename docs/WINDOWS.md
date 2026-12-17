# Elite Sound V1 en Windows x64

Guía para instalar la build precompilada de **Elite Sound V1** en Windows y separar stems con el **AI Stem Separator** integrado. Todo el procesamiento ocurre en tu equipo: sin cuentas, sin subidas y sin suscripciones.

## Requisitos

- Windows 10 u 11 de 64 bits (x64).
- GPU NVIDIA para la instalación automática del entorno de generación. La build se probó con una **NVIDIA GeForce RTX 3050 de 6 GB**.
- Unos **13 GB libres** para los modelos de generación, más espacio para el entorno Python, las canciones y los stems.
- Conexión a internet en la primera instalación (entorno Python, modelos de generación y modelos del separador).
- No necesitas instalar Rust ni Python: el instalador descarga `uv` y prepara el entorno gestionado.

Si tu GPU es AMD o no tienes NVIDIA, `acemusic setup` se detiene con un mensaje claro. Consulta [AMD GPU on Windows](INSTALL.md#amd-gpu-on-windows) y usa `ACEMUSIC_PYTHON` con un entorno preparado manualmente.

## Instalar

### Opción A — instalador en una línea (recomendado)

Abre **PowerShell** y ejecuta:

```powershell
irm https://github.com/nachoweb3/elite-sound-v1/releases/latest/download/install.ps1 | iex
```

El instalador:

1. Descarga `acemusic-windows-amd64.zip` y su `.sha256` desde la última release.
2. Comprueba el SHA-256 del ZIP.
3. Instala `acemusic.exe` en `%USERPROFILE%\.local\bin`.
4. Ejecuta `acemusic setup` para preparar el entorno Python con `uv`.
5. Ejecuta `acemusic download` para descargar los modelos de generación de tu GPU.

La primera vez descarga varios GB y puede tardar. Si se interrumpe, vuelve a ejecutar `acemusic download` para continuar. El instalador no modifica el `PATH` ni los archivos de inicio de PowerShell.

### Opción B — descarga manual

1. Descarga de la release:
   - `acemusic-windows-amd64.zip`
   - `acemusic-windows-amd64.zip.sha256`
   - `install.ps1`
2. Comprueba el checksum en PowerShell (debe coincidir con el valor del `.sha256`):

   ```powershell
   (Get-FileHash .\acemusic-windows-amd64.zip -Algorithm SHA256).Hash
   Get-Content .\acemusic-windows-amd64.zip.sha256
   ```

3. Instala el programa desde el ZIP:

   ```powershell
   powershell -ExecutionPolicy Bypass -File .\install.ps1 -Archive .\acemusic-windows-amd64.zip
   ```

4. Prepara el entorno y descarga los modelos:

   ```powershell
   & "$env:USERPROFILE\.local\bin\acemusic.exe" setup
   & "$env:USERPROFILE\.local\bin\acemusic.exe" download
   ```

   Si `%USERPROFILE%\.local\bin` ya está en tu `PATH`, puedes usar `acemusic setup` y `acemusic download`.

El ZIP contiene `acemusic.exe`, `install.ps1` y esta guía (`WINDOWS.md`). `install.ps1 -Archive` instala solo el programa; los pasos 4 son necesarios para preparar Python y los modelos.

## Arrancar Elite Sound V1

```powershell
acemusic service start
```

Cuando el servicio esté listo, abre en el navegador:

**http://127.0.0.1:23765**

Si `acemusic` no se reconoce en PowerShell, usa la ruta completa:

```powershell
& "$env:USERPROFILE\.local\bin\acemusic.exe" service start
```

Para detener el servicio:

```powershell
acemusic service stop
```

También puedes generar una canción desde la terminal:

```powershell
acemusic run "una canción de synthwave nocturno en español" -o cancion.flac
```

## Separar stems

El separador usa **Demucs 4.1.0** en local, como proceso aislado. No cambia el motor de generación ni sube audio a ningún servidor.

### 1. Instalar los modelos del separador (solo la primera vez)

1. Abre Elite Sound V1 en `http://127.0.0.1:23765`.
2. Entra en **Settings** (icono de ajustes) → **Audio Separation Models**.
3. Descarga **HTDemucs 6-stem** (unos 52 MB). Es el modelo que usan **Vocal Separation** y **Multi-Stem Separation**.
4. Opcional: descarga **HTDemucs** (unos 80 MB), el respaldo de 4 stems para Multi-Stem cuando no se piden guitarra ni piano.

La descarga siempre pide confirmación. Los pesos vienen de Hugging Face, se verifican con SHA-256 y se guardan en `%USERPROFILE%\.local\share\acemusic\models\audio-separation\`.

### 2. Separar una canción

1. Ten una canción terminada en la biblioteca (generada en Elite Sound V1 o añadida con **Upload**).
2. Pulsa **Separate Audio** en la fila de la biblioteca o en las acciones de la canción. Si ya existe una separación, el botón dice **View Stems**.
3. Elige el modo:
   - **Vocal Separation** (recomendado): crea `vocals` e `instrumental`.
   - **Multi-Stem Separation**: elige Vocals, Drums, Bass, Guitar, Keyboard / Piano y Other / Remaining instruments.
4. Elige formato y calidad: WAV 24/16 bits, FLAC 24/16 bits o MP3 320/192 kbps.
5. Elige el dispositivo (**Automatic**, **GPU** o **CPU**) y la carpeta de destino. Por defecto se guarda en `NombreDeLaCancion/stems/` dentro de la carpeta de salida de Elite Sound V1.
6. Pulsa **Separate selected tracks** / **Separate Audio** y espera a que termine el trabajo.

La opción **Preserve the original song** está siempre activada: el audio original no se modifica, mueve ni sobrescribe. Si ya existen stems con ese nombre, la app pide confirmación antes de reemplazarlos.

### 3. Escuchar y descargar

- Cada stem tiene su reproductor con Play/Pause, búsqueda, tiempo y volumen.
- **Download All Stems (ZIP)** construye y descarga un ZIP con todos los stems.
- **Open Output Folder** abre la carpeta de salida en el Explorador de Windows.
- **View Stems** recupera las separaciones guardadas de una canción; **New Separation** crea otra con distintos stems o formato.
- El panel se puede minimizar y el trabajo sigue en segundo plano aunque recargues la página.

Más detalle del separador, API y seguridad: [docs/SEPARATION.md](SEPARATION.md).

## Actualizar y volver atrás

- `acemusic update` comprueba si hay una release más nueva.
- Para actualizar, vuelve a ejecutar el instalador en una línea. Si ya existe una instalación, solo se reemplaza el programa; la configuración, los modelos y las canciones se conservan.
- Para restaurar el programa anterior:

  ```powershell
  powershell -ExecutionPolicy Bypass -File .\install.ps1 -Rollback
  ```

  El script `install.ps1` debe estar descargado en una carpeta local para pasarle `-Rollback`.

## Desinstalar

1. Detén el servicio: `acemusic service stop`.
2. Borra `%USERPROFILE%\.local\bin\acemusic.exe` (y `acemusic.previous.exe` si existe).
3. Opcional: borra `%USERPROFILE%\.local\share\acemusic` para eliminar modelos, ajustes y canciones generadas.

## Problemas frecuentes

| Problema | Solución |
| --- | --- |
| `acemusic` no se reconoce | Usa `& "$env:USERPROFILE\.local\bin\acemusic.exe"` o añade `%USERPROFILE%\.local\bin` al `PATH`. |
| `acemusic setup` falla por GPU | La instalación automática necesita NVIDIA CUDA. En AMD, sigue [AMD GPU on Windows](INSTALL.md#amd-gpu-on-windows). |
| No aparecen los modelos del separador | Ve a **Settings → Audio Separation Models** y descarga **HTDemucs 6-stem** con confirmación. |
| El puerto 23765 está ocupado | Ejecuta `acemusic ps` para ver la dirección activa o detén el servicio con `acemusic service stop`. |
| La descarga de modelos se cortó | Ejecuta `acemusic download` otra vez; continúa desde lo descargado. |
