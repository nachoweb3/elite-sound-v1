<p align="center">
  <img src="src/web/logo.jpg" alt="Elite Sound V1" width="112">
</p>

<h1 align="center">Elite Sound V1</h1>

<p align="center">
  <strong>Estudio local de música con IA + separador de stems</strong><br>
  Creado por <a href="https://x.com/nacho_web3_">@nacho_web3_</a>
</p>

<p align="center">
  <a href="https://github.com/nachoweb3/elite-sound-v1"><img alt="GitHub" src="https://img.shields.io/badge/GitHub-nachoweb3%2Felite--sound--v1-7c5cff?style=flat-square&logo=github"></a>
  <img alt="Local first" src="https://img.shields.io/badge/local--first-sin%20nube-3ef2c5?style=flat-square">
  <img alt="Demucs" src="https://img.shields.io/badge/stems-Demucs%204.1.0-7c5cff?style=flat-square">
  <img alt="License" src="https://img.shields.io/badge/licencia-Apache%202.0-3ef2c5?style=flat-square">
</p>

**Elite Sound V1** es un estudio de música local para Windows, Linux y macOS. Genera canciones completas desde una descripción y una letra, las reproduce mientras se escriben, guarda todas sus versiones y añade un **AI Stem Separator** integrado para extraer voz, instrumental o instrumentos individuales de cualquier canción terminada. Todo se procesa en tu equipo: sin cuentas, sin subidas y sin suscripciones.

## Capturas

| Biblioteca y compositor | Separación por voz e instrumental |
| --- | --- |
| ![Biblioteca de Elite Sound V1](docs/screenshots/studio.png) | ![Resultado de Vocal Separation con Vocals e Instrumental](docs/screenshots/separation-vocal.png) |

| Multi-Stem Separation (6 pistas) | Nuevo trabajo de separación |
| --- | --- |
| ![Resultado Multi-Stem con Vocals, Drums, Bass, Guitar, Keyboard / Piano y Other](docs/screenshots/separation-multi.png) | ![Configuración de modo, formato, destino y dispositivo](docs/screenshots/separation-setup.png) |

| Inicio | Ajustes · Audio Separation Models |
| --- | --- |
| ![Pantalla de inicio](docs/screenshots/home.png) | ![Modelos Demucs instalados y estado del motor](docs/screenshots/models.png) |

## Características

### Generación local de canciones

- **Canciones completas desde un prompt:** descripción y letra opcional; hasta 10 minutos de audio estéreo a 48 kHz, con voz en 30 idiomas o instrumental.
- **Streaming:** puedes escuchar la canción mientras se escribe; cada versión queda guardada en la biblioteca.
- **Inglés, español y más:** la interfaz y los textos están traducidos a varios idiomas.
- **Plan y partitura:** genera primero un plan y una partitura editable en notación ABC; permite cambiar melodía, tonalidad, compás y duración, y seguir los cambios en la nueva versión.
- **Covers y versiones:** haz una versión desde otra canción de la biblioteca o desde un archivo, reutiliza entradas, cambia el punto de partida o regenera desde un punto concreto.
- **Flujo de trabajo:** biblioteca con vistas de lista y portadas, búsqueda, filtros, orden, favoritos, espacios de trabajo, listas de reproducción y carga de audio de referencia.
- **Exportación:** FLAC, WAV y MP3 desde la propia app o con la línea de comandos.
- **200 ejemplos incluidos** en 30 idiomas para empezar desde cero.

### AI Stem Separator

Integrado en la biblioteca y en la ficha de cada canción:

- **Separar desde cualquier canción terminada:** botón **Separate Audio** en la fila de la biblioteca o en la canción actual. Cuando ya existe una separación, el botón cambia a **View Stems**.
- **Modo A · Vocal Separation (recomendado):** crea `vocals` e `instrumental`.
- **Modo B · Multi-Stem Separation:** elige entre Vocals, Drums, Bass, Guitar, Keyboard / Piano y Other / Remaining instruments. Incluye **Select all**, **Deselect all** y **Separate selected tracks**.
- **Stems no disponibles con aviso claro:** Backing Vocals, Percussion, Strings, Synth, Brass, Woodwinds y Sound Effects / FX aparecen desactivados con el motivo: quedan incluidos en Vocals u Other / Remaining instruments.
- **Formatos y calidad:** WAV 24 bits o 16 bits, FLAC 24 bits o 16 bits, MP3 320 o 192 kbps, a 44,1 kHz estéreo.
- **Dispositivo:** Automático (usa CUDA cuando hay al menos 1,8 GB de VRAM libre y, si no, CPU), GPU NVIDIA CUDA o CPU.
- **Destino:** carpeta propia por defecto `NombreDeLaCanción/stems/` dentro de la carpeta de salida de Elite Sound V1, o una carpeta personalizada. La ruta se valida para impedir salir de la carpeta permitida.
- **Original preservado:** la opción **Preserve the original song** está siempre activada. El audio original nunca se modifica, mueve ni sobrescribe.
- **Sin sobrescrituras silenciosas:** si los archivos ya existen, el servicio responde con conflicto y la app pide confirmación antes de reemplazarlos.
- **Panel lateral no modal:** puedes seguir usando Elite Sound V1 mientras trabajas. Al minimizarlo queda un indicador en segundo plano que muestra el progreso y permite reabrirlo; el trabajo continúa aunque se recargue la página.
- **Progreso real y cancelación:** la barra solo muestra un porcentaje cuando el motor informa de progreso real durante la separación; en las demás fases usa un estado indeterminado. Cancelar detiene el trabajo sin dejar archivos parciales.
- **Resultados:** tarjetas destacadas y reproductores independientes para Vocals e Instrumental; el resto de stems aparecen agrupados. Cada reproductor tiene Play/Pause, búsqueda en la barra, tiempo y volumen propio. El audio original no modificado también se puede reproducir.
- **Descargas:** botón por stem, **Download All Stems (ZIP)** que construye el ZIP bajo demanda y **Open Output Folder** para abrir la carpeta de salida en el explorador del sistema.
- **Historial persistente:** cada canción recuerda sus separaciones y permite abrir resultados anteriores o crear una nueva separación. El historial y los metadatos sobreviven al reinicio del servicio.
- **Gestión de modelos:** en **Settings → Audio Separation Models** se ven tamaño, compatibilidad GPU, estado, modos y botones **Update** / **Remove** con confirmación. Los pesos se descargan de Hugging Face, se verifican con SHA-256 y se guardan en `~/.local/share/acemusic/models/audio-separation/`.

#### Motor de separación

El motor instalado es **Demucs 4.1.0**, dentro del entorno Python gestionado por la app, como proceso trabajador aislado. El servicio Rust controla validación, progreso, cancelación, persistencia, staging y entrega de archivos.

| Modelo | Tamaño | Stems | Uso |
| --- | --- | --- | --- |
| `htdemucs` (HTDemucs) | 80,1 MB | vocals, drums, bass, other | Respaldo de Multi-Stem cuando falta el modelo de 6 pistas y no se piden guitarra ni piano |
| `htdemucs_6s` (HTDemucs 6-stem) | 52,3 MB | vocals, drums, bass, guitar, piano, other | Vocal Separation y Multi-Stem |

**Sobre ACE-Step 1.5 Extract:** su tarea `extract` exige un modelo **Base** (`acestep-v15-base` o `acestep-v15-xl-base`). Elite Sound V1 instala modelos Flash / Turbo de generación y no tiene ningún Base; además, el XL Base pide al menos 12 GB de VRAM. La app lo explica en Ajustes y nunca cambia, descarga ni sustituye el modelo de generación instalado. La interfaz del motor es independiente y podría admitir otros motores en el futuro.

### Elite Sound DAW

- **Cómo abrirlo:** inicia el servicio con `acemusic service start` y abre `http://127.0.0.1:23765`. Pulsa **DAW** en la barra superior, **Abrir en DAW** en una canción terminada, **Open in DAW** en los resultados de separación, o abre directamente `http://127.0.0.1:23765/daw.html`.
- **Pistas separadas e importación:** carga las pistas de una separación de Elite Sound o importa/arrastra WAV, MP3, FLAC, OGG, M4A, AAC u OPUS.
- **Mezcla:** reproducción, pausa, detener, playhead en la línea de tiempo, waveforms, zoom, mute (`M`), solo (`S`), volumen, pan y EQ de 3 bandas por pista y master.
- **Edición:** campos **Start** / **End** para recortar clips sin destruir el audio y botón **✂** para dividir en la posición del playhead.
- **Plugins (FX):** rack de hasta 10 efectos por pista y en el master (EQ 3 bandas, compresor, reverb, delay, chorus, flanger, distorsión, filtro, tremolo y limiter), con parámetros, bypass y persistencia.
- **Automatización:** carriles de volumen, pan y parámetros de plugins con curvas de puntos; se aplican en reproducción y exportación.
- **Grabación:** graba una pista nueva con el micrófono mientras las pistas existentes suenan como acompañamiento (usa auriculares).
- **MIDI:** entrada MIDI del navegador con sintetizador básico para monitorizar notas.
- **Exportar:** renderiza la mezcla a WAV estéreo 16 bits a 48 kHz aplicando mute, solo, volumen, pan, EQ, plugins, automatización y master, con medidor de pico y aviso de clipping. El audio no sale del equipo.
- **Proyectos:** guardado automático en el navegador (IndexedDB) y reapertura desde **Proyectos guardados**.
- **Alcance:** DAW simplificado con Web Audio API, inspirado en el modelo multipista de [Ardour](https://github.com/Ardour/ardour); no es un fork compilado de Ardour y no admite plugins VST/AU externos. Guía: [docs/DAW.md](docs/DAW.md).

### Estudio, escritorio y línea de comandos

- **Programa único:** `acemusic` funciona como app web local, servicio en segundo plano con API HTTP, cliente de línea de comandos, app de escritorio y skill para agentes.
- **Servicio local:** escucha en `http://127.0.0.1:23765`; el modelo y el entorno Python se cargan una vez y se comparten entre pestañas y clientes.
- **Perfil de rendimiento:** mide el equipo y muestra el estado del modelo, el motor de audio y los tiempos de carga.
- **Interfaz propia:** tema oscuro violeta→mint, logo propio, tarjetas y paneles rediseñados para Elite Sound V1.

## Verificación real

Probado con una canción generada de 161,8 s en un equipo con **NVIDIA GeForce RTX 3050 de 6 GB**:

| Prueba | Resultado observado |
| --- | --- |
| Vocal Separation · WAV 24 bits | Completada en 65,5 s; `vocals.wav` e `instrumental.wav` de 42.812.324 bytes, 24 bits, estéreo, 44,1 kHz, 161,8 s, sin silencio |
| Multi-Stem · FLAC 16 bits | Completada en 78,8 s; 6 stems (`vocals`, `drums`, `bass`, `guitar`, `piano`, `other`), FLAC 16 bits verificado con `ffprobe`, todos sin silencio |
| MP3 320 kbps a carpeta personalizada | Completada en 131 s; MP3 320 kbps, 161,8 s |
| ZIP y descarga | ZIP válido con los 6 FLAC; cada stem y el original se sirven con HTTP 200 |
| Original intacto | El original servido coincide byte a byte con la copia de seguridad |
| Conflicto y cancelación | Sin confirmación devuelve HTTP 409; al cancelar una sobrescritura no cambia ningún stem ni el original y no quedan archivos parciales |
| Seguridad de rutas | Ruta relativa con `..` rechazada con HTTP 400; `preserve_original: false` rechazado |
| Modelos | Sin `confirm: true`, borrar un modelo devuelve HTTP 409 y exige confirmación |

Son medidas de este equipo concreto; el tiempo depende de la GPU, la VRAM libre y los stems elegidos.

## Instalación en Windows

La release incluye una build precompilada para **Windows x64**: [descargar la última release](https://github.com/nachoweb3/elite-sound-v1/releases/latest).

Abre PowerShell y ejecuta el instalador:

```powershell
irm https://github.com/nachoweb3/elite-sound-v1/releases/latest/download/install.ps1 | iex
```

El instalador descarga `acemusic-windows-amd64.zip`, verifica su SHA-256, instala `acemusic.exe` en `%USERPROFILE%\.local\bin`, prepara el entorno Python con `uv` y descarga los modelos de generación para tu GPU. Después:

```powershell
acemusic service start
```

y abre **http://127.0.0.1:23765** en el navegador. La primera vez se descargan varios GB (unos 13 GB de modelos más el entorno). La instalación automática necesita una GPU NVIDIA; para AMD o una instalación manual, consulta [docs/WINDOWS.md](docs/WINDOWS.md).

Para separar stems: entra en **Settings → Audio Separation Models**, descarga **HTDemucs 6-stem** (unos 52 MB, con confirmación), abre una canción y pulsa **Separate Audio**. Elige **Vocal Separation** (vocals + instrumental) o **Multi-Stem Separation** (hasta 6 stems), el formato y el destino. El original nunca se modifica y puedes descargar cada stem o todos en un ZIP. Guía completa: [docs/WINDOWS.md](docs/WINDOWS.md) y [docs/SEPARATION.md](docs/SEPARATION.md).

### Si el servicio falla al cargar por poca VRAM

Si `acemusic service start` termina con `Startup failed` o `acemusic ps --json` muestra `"readiness": "failed"`, revisa el final de `%USERPROFILE%\.config\acemusic\service.log`. Si aparece `Free memory on device cuda:0 ... less than desired GPU memory utilization (0.5, 3.0 GiB)`, falta VRAM libre: el modelo de lenguaje necesita unos **3 GiB libres**.

1. Mira cuánta VRAM hay libre:

   ```powershell
   nvidia-smi --query-gpu=memory.free --format=csv
   ```

   También puedes ver qué programa usa la GPU en **Administrador de tareas → Rendimiento → GPU**.
2. Cierra aplicaciones que usen GPU (LM Studio/Bionic, juegos, OBS, navegadores con muchas pestañas, fondos animados) hasta tener unos **3 GiB libres**. No cierres `dwm.exe`: es el escritorio de Windows.
3. Reinicia el servicio:

   ```powershell
   acemusic service stop
   acemusic service start
   ```

   Si `acemusic` no está en el `PATH` o usas una biblioteca personalizada:

   ```powershell
   & "$env:USERPROFILE\.local\bin\acemusic.exe" service stop
   & "$env:USERPROFILE\.local\bin\acemusic.exe" service start --models "$env:USERPROFILE\.local\share\acemusic\models" --out "$env:USERPROFILE\.local\share\acemusic\outputs"
   ```

4. Comprueba que quedó listo:

   ```powershell
   acemusic ps --json
   ```

   Debe mostrar `"readiness": "ready"`. El DAW y la biblioteca pueden abrirse aunque la carga del modelo haya fallado, pero la generación no funciona hasta liberar VRAM y reiniciar el servicio. El separador de stems puede seguir funcionando en CPU.

### Desde el código fuente

Requisitos: Rust 1.89 o superior (1.90 para la app de escritorio), Python 3.12 o superior para el entorno gestionado con `uv`, y en Windows las Build Tools de Visual Studio con MSVC. Consulta [docs/INSTALL.md](docs/INSTALL.md) para todos los backends, precisión y hardware.

```sh
# Compilar el programa (Windows, Linux o macOS)
cargo build --release --locked

# Arrancar el servicio y abrir la app en http://127.0.0.1:23765
./target/release/acemusic service start
./target/release/acemusic run "una canción de synthwave nocturno en español" -o cancion.flac
```

En la primera puesta en marcha, la app prepara su entorno Python y los modelos de generación para tu GPU. Los modelos del separador se instalan desde **Configuración → Audio Separation Models**; la descarga siempre necesita confirmación. En **docs/APP.md** y **docs/CLI.md** están el flujo completo y todos los comandos.

## Estructura del proyecto

| Carpeta | Contenido |
| --- | --- |
| `src/crates/acemusic/` | Programa `acemusic`: CLI, servicio HTTP, cola, biblioteca y `daemon/separation.rs` |
| `src/separation/` | Motor Demucs aislado y su protocolo de eventos |
| `src/web/` | Interfaz: HTML, CSS, JavaScript, i18n, logo y paneles del separador |
| `acemusic/` | Ejecutor Python de generación: modelo de lenguaje, DiT, decoder, pipeline y utilidades |
| `src/desktop/` | Shell Tauri 2 |
| `docs/` | Guías técnicas, API, separador y capturas |
| `skills/acemusic/` | Skill y referencias para manejar `acemusic` con agentes |

## Documentación

| Documento | Qué cubre |
| --- | --- |
| [Windows x64](docs/WINDOWS.md) | Instalación desde la release, inicio y separación de stems paso a paso |
| [Instalación y modelos](docs/INSTALL.md) | Hardware, backends, precisión, modelos y compilación |
| [AI Stem Separator](docs/SEPARATION.md) | Uso, motores, modelos, API y decisiones técnicas |
| [App](docs/APP.md) y [escritorio](docs/desktop.md) | Interfaz, biblioteca, ajustes y cliente de escritorio |
| [Línea de comandos](docs/CLI.md) y [referencia CLI](skills/acemusic/references/cli.md) | Todos los comandos y opciones |
| [API HTTP](docs/API.md) | Endpoints, ejemplos y códigos de error |
| [Covers](docs/COVER.md) y [prompts](docs/PROMPTING.md) | Covers, partituras ABC y cómo escribir descripciones |
| [Cómo funciona](docs/HOW_IT_WORKS.md) | Modelo de lenguaje, DiT, decoder y streaming |
| [Desarrollo](docs/DEVELOPMENT.md) | Carpetas, pruebas e interfaces internas |
| [Agradecimientos](docs/ACKNOWLEDGEMENTS.md) | Trabajo y componentes de terceros |

## Licencia

Código fuente bajo [Apache License 2.0](LICENSE). Los pesos de los modelos conservan sus licencias originales; los componentes de terceros están listados en [Agradecimientos y código de terceros](docs/ACKNOWLEDGEMENTS.md).

**Elite Sound V1** está desarrollado y mantenido por [@nacho_web3_](https://x.com/nacho_web3_). El motor de generación se apoya en el proyecto open source ACE Music V1 Flash (Apache 2.0).
