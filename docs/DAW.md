# Elite Sound DAW

DAW multipista simplificado integrado en **Elite Sound V1**, creado por **@nacho_web3**. Funciona en el navegador con Web Audio API y se sirve desde el mismo servicio local en `/daw.html`. El audio no se sube a ningún servidor.

## Cómo abrirlo

- Pulsa **DAW** en la barra superior de Elite Sound V1.
- Abre una canción terminada y pulsa **Abrir en DAW**: se cargan sus pistas separadas.
- En los resultados de **Separate Audio**, pulsa **Open in DAW** para cargar ese trabajo de separación.
- Abre directamente `http://127.0.0.1:23765/daw.html`.

Si la canción todavía no tiene pistas separadas, el DAW lo indica y puedes importar archivos o ejecutar una separación en Elite Sound.

## Cargar pistas

- **Desde Elite Sound:** en la pantalla inicial del DAW, despliega **Cargar pistas separadas de Elite Sound**, elige una canción con separaciones completadas y pulsa **Cargar en el DAW**.
- **Desde archivos:** pulsa **Importar pistas** o arrastra archivos de audio al área de trabajo. Formatos habituales: WAV, MP3, FLAC, OGG, M4A, AAC u OPUS.
- Cada pista se dibuja con su waveform y se puede renombrar, silenciar, marcar en solo, ajustar de volumen, panorama y EQ de 3 bandas, o eliminar.

## Mezcla y reproducción

- **Reproducir / pausar:** botón central o barra espaciadora.
- **Detener:** botón cuadrado; vuelve al inicio.
- **Ir al inicio:** botón de rebobinado o tecla Inicio.
- **Buscar posición:** haz clic en la línea de tiempo o en la waveform de una pista.
- **Master:** controla el volumen general de la reproducción y de la exportación.
- **Mute / Solo:** `M` silencia una pista; `S` deja sonar solo las pistas marcadas en solo. Si hay una pista en solo, las demás se silencian.
- **Zoom:** control deslizante de 1x a 8x; las waveforms se redibujan con la nueva escala.
- **Pan:** control por pista de izquierda a derecha.

## Edición

- **Trim:** cada pista tiene campos **Start** y **End** (en segundos, con dos decimales) para recortar el inicio y el final del clip sin borrar el audio original.
- **Split:** el botón **✂** parte la pista en la posición del playhead. Se crean dos clips con el mismo nombre y material recortado.
- **Atajos:** `Supr` / `Backspace` elimina la pista seleccionada; `Esc` cierra diálogos y menús; `+` / `-` cambian el zoom.

## Plugins (FX)

Cada pista y el máster tienen su propia cadena de plugins de hasta 10 efectos. Pulsa **FX** en una pista o **FX Master** en el menú para abrir el rack.

Efectos disponibles: **EQ 3 bandas, Compresor, Reverb, Delay, Chorus, Flanger, Distorsión, Filtro, Tremolo y Limiter**. Cada plugin tiene parámetros ajustables y un interruptor **Bypass**. La cadena se aplica en la reproducción y en la exportación offline. La configuración se guarda con el proyecto.

## Automatización

Cada pista tiene un carril de automatización con curvas de puntos. Puedes automatizar **volumen**, **pan** y los parámetros de sus plugins. La curva se dibuja en un lienzo: haz clic para añadir puntos y arrástralos para cambiar el valor. La automatización se aplica en la reproducción y en la exportación.

## Grabación

Pulsa **● Grabar** para grabar una nueva pista con el micrófono del equipo. Si ya hay pistas, el DAW las reproduce desde el inicio como acompañamiento mientras graba; usa auriculares para evitar realimentación. Al detener, la grabación se añade como una pista nueva y el acompañamiento vuelve al inicio. El navegador debe permitir el acceso al micrófono.

## MIDI

Pulsa **MIDI** en el menú para conectar una entrada MIDI del navegador (Web MIDI API). Las notas MIDI que llegan se escuchan con un sintetizador básico de Web Audio para monitorizar o ensayar. No se graban ni editan eventos MIDI todavía.

## Exportar mezcla

Pulsa **Exportar mezcla WAV**. El DAW renderiza todas las pistas con `OfflineAudioContext` a **WAV estéreo, 16 bits, 48 kHz**, aplicando mute, solo, volumen, pan, EQ, plugins, automatización y master. El archivo se descarga como `<título>-mix.wav`.

Durante la exportación se mide el **pico** de la mezcla. Si el pico llega a 0 dBFS o lo supera, el DAW avisa de posible clipping antes de descargar el archivo.

Pulsa **Guardar en biblioteca** para subir esa misma mezcla a la biblioteca de Elite Sound como una nueva canción (WAV, completa, lista para reproducir).

## Proyectos

El proyecto guarda pistas, volumen, mute/solo, pan, fade, EQ, plugins, automatización, master y canción de origen. Se guarda automáticamente en el navegador (IndexedDB) y se puede reabrir desde **Proyectos guardados** en el menú. La línea de tiempo y los stems se mantienen en memoria mientras la página está abierta.

## Alcance y licencia

Elite Sound DAW es un editor simplificado inspirado en el modelo multipista de [Ardour](https://github.com/Ardour/ardour), pero **no es un fork ni una copia compilada de Ardour**. No admite plugins VST/AU externos; los efectos son plugins internos de Web Audio. El MIDI es solo de entrada y monitorización. La grabación usa el micrófono del navegador. El proyecto es parte de Elite Sound V1 y se distribuye bajo Apache License 2.0.
