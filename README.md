# Estudio de ajedrez

Entrenador web adaptable a móviles con posiciones extraídas de partidas PGN y análisis local de Stockfish.

## Entrenar

1. Introduce un usuario, el tiempo por ejercicio y el número de ejercicios. Elige jugar con blancas, negras o ambos colores al azar. Cada nombre identifica un historial; no es una contraseña.
2. Selecciona una base de partidas PGN. Opcionalmente, limita las posiciones a un intervalo de jugadas, por ejemplo `20-40`. En navegadores compatibles se recuerda el archivo y se puede solicitar permiso para abrirlo de nuevo; en otros se recuerda solo el nombre y hay que seleccionarlo otra vez. El navegador no permite recuperar una ruta arbitraria sin permiso.
3. Conecta Google Drive para recuperar tu historial y guardar los resultados. El resumen incluye un historial por día. Sin conexión, el progreso se conserva solo en el almacenamiento local de ese navegador.
4. Empieza la sesión. El reloj comienza después del análisis. Para mover, toca origen y destino; las promociones son a dama. Al acabar, pulsa **Siguiente ejercicio**.

Stockfish analiza hasta tres alternativas durante 15 segundos. Si la jugada elegida no está entre ellas, se analiza también durante 15 segundos. El reloj del ejercicio se detiene mientras se valora la respuesta. Una jugada es correcta si está a 0,50 peones o menos de la mejor, o si ambas valoraciones indican mate del mismo signo. Se suman 10 puntos por acierto, se restan 10 por error y 20 por tiempo agotado. Las valoraciones se muestran desde el lado que juega. Las flechas verde, amarilla y naranja representan respectivamente la primera, segunda y tercera opción; si hay menos movimientos legales, se muestran los disponibles.

Las posiciones falladas o no respondidas se guardan en el historial del usuario y se sincronizan con Drive. Tras al menos tres ejercicios intermedios, pueden reaparecer ocasionalmente (20 % de probabilidad por ejercicio cuando hay alguna apta), respetando el color y el intervalo elegidos. Hay al menos tres ejercicios entre repasos programados; el sorteo normal también puede repetir posiciones, especialmente con bases pequeñas. Al acertar una posición deja de estar pendiente; si se vuelve a fallar, sigue pendiente. Las posiciones repetidas muestran un aviso. El historial anterior a esta función no incluye posiciones y no puede recuperarlas.

## Google Drive

Se usa el mismo cliente OAuth web que WEB_COMIDAS y la carpeta de Drive configurada en `config.js` (`1H40CnjADjoT5MNb-v5f7WBI65NzCL-bl`). Autoriza una cuenta que tenga acceso a ella. Cada usuario tiene su propio archivo JSON en esa carpeta; el nombre del archivo se deriva del usuario, y el historial también se guarda localmente. Los resultados locales pendientes se combinan con los de Drive al conectar. Si falla la sincronización, se indica y el progreso local queda pendiente para el próximo intento.

Para usar siempre la misma base, conecta Drive, elige el PGN y pulsa **Guardar PGN actual en Drive**. Se sube como `ajedrez_partidas.pgn` mediante bloques; el archivo se carga automáticamente al conectar desde cualquier dispositivo. Todos los usuarios de la carpeta comparten esa base: volver a guardarla la reemplaza. Si eliges otro PGN manualmente, se usa solo para esa sesión salvo que vuelvas a guardarlo en Drive. Con archivos grandes la primera carga y la subida pueden tardar y consumir datos móviles.

El nombre de usuario no protege el historial: cualquiera con acceso a la carpeta y a la aplicación puede usar ese nombre. No utilices el mismo perfil simultáneamente en varios dispositivos: Drive no ofrece aquí bloqueo de escritura y pueden producirse conflictos; sincroniza un dispositivo antes de usar otro. No borres los datos locales hasta confirmar que se han sincronizado.

En Google Cloud deben estar habilitados la API de Drive, la pantalla de consentimiento y los orígenes web autorizados para el cliente de `config.js`. Para GitHub Pages autoriza `https://swimpiii.github.io`; para pruebas locales autoriza `http://localhost:5512`. Si el proyecto OAuth está en pruebas, añade las cuentas necesarias como usuarios de prueba.

## Ejecutar y publicar

Desde esta carpeta ejecuta `python -m http.server 5512` y abre `http://localhost:5512/`. OAuth requiere HTTP o HTTPS, no `file://`.

El workflow de GitHub Actions publica la rama `main` en GitHub Pages. En el repositorio `SwimPiii/PROGRAMA_ESTUDIO_AJEDREZ`, configura **Settings → Pages → Build and deployment → Source: GitHub Actions**. La dirección prevista es `https://swimpiii.github.io/PROGRAMA_ESTUDIO_AJEDREZ/` una vez publicado.

La base de datos PGN no se sube a GitHub. `basededatos.pgn` está excluido del repositorio por su tamaño.
