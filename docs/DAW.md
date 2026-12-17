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
- Cada pista se dibuja con su waveform y se puede renombrar, silenciar, marcar en solo, ajustar de volumen o eliminar.

## Mezcla y reproducción

- **Reproducir / pausar:** botón central o barra espaciadora.
- **Detener:** botón cuadrado; vuelve al inicio.
- **Ir al inicio:** botón de rebobinado o tecla Inicio.
- **Buscar posición:** haz clic en la línea de tiempo o en la waveform de una pista.
- **Master:** controla el volumen general de la reproducción y de la exportación.
- **Mute / Solo:** `M` silencia una pista; `S` deja sonar solo las pistas marcadas en solo. Si hay una pista en solo, las demás se silencian.

## Exportar mezcla

Pulsa **Exportar mezcla WAV**. El DAW renderiza todas las pistas con `OfflineAudioContext` a **WAV estéreo, 16 bits, 48 kHz**, aplicando mute, solo, volumen por pista y master. El archivo se descarga como `<título>-mix.wav`.

## Alcance y licencia

Elite Sound DAW es un editor simplificado inspirado en el modelo multipista de [Ardour](https://github.com/Ardour/ardour), pero **no es un fork ni una copia compilada de Ardour**. No admite plugins VST/AU, MIDI, automatización, edición destructiva ni grabación de audio. La línea de tiempo y los stems se mantienen en memoria mientras la página está abierta.
