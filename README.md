# Estudio de ajedrez

Entrenador web adaptable a móviles con posiciones extraídas de partidas PGN y análisis local de Stockfish.

## Entrenar

1. Introduce un usuario, el tiempo por decisión, el número de ejercicios y las decisiones consecutivas por ejercicio (entre 1 y 50; por defecto, 1). Elige jugar con blancas, negras o ambos colores al azar. Cada nombre identifica un historial; no es una contraseña.
2. Selecciona una base de partidas PGN. Opcionalmente, limita las posiciones a un intervalo de jugadas, por ejemplo `20-40`. En navegadores compatibles se recuerda el archivo y se puede solicitar permiso para abrirlo de nuevo; en otros se recuerda solo el nombre y hay que seleccionarlo otra vez. El navegador no permite recuperar una ruta arbitraria sin permiso.
3. Conecta Google Drive para recuperar tu historial y guardar los resultados. El resumen incluye un historial por día. Sin conexión, el progreso se conserva solo en el almacenamiento local de ese navegador.
4. Empieza la sesión. El reloj comienza después del análisis y se reinicia en cada decisión. Para mover, toca origen y destino; las promociones son a dama. Si la jugada es correcta y quedan decisiones, Stockfish juega su mejor respuesta y continúa el ejercicio con una nueva posición. Un error o el tiempo agotado termina el ejercicio; también termina si la partida acaba en mate o tablas antes de llegar al número elegido. Al acabar, pulsa **Siguiente ejercicio**. Tras el último ejercicio se muestra el resumen; la pantalla inicial permite consultar el historial de sesiones terminadas y una gráfica del porcentaje de aciertos de las últimas 20. Si sales antes de acabar, se conservan las decisiones ya puntuadas, pero no se registra una sesión terminada.

Stockfish analiza hasta tres alternativas durante 15 segundos y calcula la respuesta del rival durante otros 15 segundos cuando debe continuar la secuencia. Si la jugada elegida no está entre las alternativas, se analiza durante 10 segundos; el reloj se detiene durante estos análisis. Las valoraciones se muestran desde el lado que juega. Al terminar el ejercicio, las flechas verde, amarilla y naranja representan respectivamente la primera, segunda y tercera opción de la última decisión; si hay menos movimientos legales, se muestran los disponibles.

La puntuación inicial sigue siendo 1000 y se mantiene la puntuación ya ganada con el sistema anterior. La nueva puntuación se aplica a los ejercicios posteriores:

- Mejor jugada del motor: **+12**.
- Otra jugada a una distancia de hasta 0,10 peones de la mejor: **+5**; hasta 0,25: **+3**; hasta 0,50: **+1**. Son aciertos.
- Jugada peor que 0,50 peones o que pierde un mate ganador: **−10**. Tiempo agotado: **−10**.
- Si ambas valoraciones son mates del mismo signo, una alternativa suma +5 si mantiene o mejora la distancia, +3 si la empeora hasta dos jugadas y +1 si la empeora más. Pasar de un mate en contra a una evaluación normal, o encontrar un mate a favor cuando la mejor línea no lo mostraba, suma +5.

Cada decisión se puntúa por separado. Un ejercicio solo cuenta como acierto si todas sus decisiones realizadas son correctas; si la partida termina antes en mate o tablas, cuenta como acierto cuando todas las decisiones realizadas lo fueron. El porcentaje de la sesión es el de ejercicios acertados, no el de jugadas individuales. Cada sesión terminada guarda aciertos, errores, tiempos agotados, mejores jugadas y variación de puntos. Las sesiones antiguas no pueden reconstruirse a partir del historial anterior.

Para reiniciar un usuario, escribe su nombre, conecta Drive y pulsa **Reiniciar estadísticas**. Tras confirmar, vuelve a 1000 puntos y se eliminan su historial, sesiones y posiciones pendientes; el PGN y los demás usuarios no se modifican. El reinicio se guarda primero en el navegador y luego se sincroniza con Drive. Si falla la sincronización, se indica y queda pendiente: vuelve a conectar antes de usar ese usuario en otro dispositivo. Sincroniza los demás dispositivos antes de usarlos; no edites el perfil en varios a la vez. La aplicación conserva una fecha de reinicio para evitar que un historial anterior vuelva a aparecer al sincronizar; las versiones anteriores del archivo que Google Drive conserve pueden seguir existiendo.

Las posiciones falladas o no respondidas se guardan en el historial del usuario y se sincronizan con Drive. Tras al menos tres ejercicios intermedios, pueden reaparecer ocasionalmente (20 % de probabilidad por ejercicio cuando hay alguna apta), respetando el color y el intervalo elegidos. Hay al menos tres ejercicios entre repasos programados; el sorteo normal también puede repetir posiciones, especialmente con bases pequeñas. Al acertar una posición deja de estar pendiente; si se vuelve a fallar, sigue pendiente. Las posiciones repetidas muestran un aviso. El historial anterior a esta función no incluye posiciones y no puede recuperarlas.

## Google Drive

Se usa el mismo cliente OAuth web que WEB_COMIDAS y la carpeta de Drive configurada en `config.js` (`1H40CnjADjoT5MNb-v5f7WBI65NzCL-bl`). Autoriza una cuenta que tenga acceso a ella. Cada usuario tiene su propio archivo JSON en esa carpeta; el nombre del archivo se deriva del usuario, y el historial también se guarda localmente. Los resultados locales pendientes se combinan con los de Drive al conectar. Si falla la sincronización, se indica y el progreso local queda pendiente para el próximo intento.

Para usar siempre la misma base, conecta Drive, elige el PGN y pulsa **Guardar PGN actual en Drive**. Se sube como `ajedrez_partidas.pgn` mediante bloques; el archivo se carga automáticamente al conectar desde cualquier dispositivo. Todos los usuarios de la carpeta comparten esa base: volver a guardarla la reemplaza. Si eliges otro PGN manualmente, se usa solo para esa sesión salvo que vuelvas a guardarlo en Drive. Con archivos grandes la primera carga y la subida pueden tardar y consumir datos móviles.

El nombre de usuario no protege el historial: cualquiera con acceso a la carpeta y a la aplicación puede usar ese nombre. No utilices el mismo perfil simultáneamente en varios dispositivos: Drive no ofrece aquí bloqueo de escritura y pueden producirse conflictos; sincroniza un dispositivo antes de usar otro. No borres los datos locales hasta confirmar que se han sincronizado.

En Google Cloud deben estar habilitados la API de Drive, la pantalla de consentimiento y los orígenes web autorizados para el cliente de `config.js`. Para GitHub Pages autoriza `https://swimpiii.github.io`; para pruebas locales autoriza `http://localhost:5512`. Si el proyecto OAuth está en pruebas, añade las cuentas necesarias como usuarios de prueba.

## Ejecutar y publicar

Desde esta carpeta ejecuta `python -m http.server 5512` y abre `http://localhost:5512/`. OAuth requiere HTTP o HTTPS, no `file://`.

Para añadir la aplicación al móvil, abre la web publicada y elige **Añadir a pantalla de inicio** en Chrome para Android o en el menú **Compartir** de Safari para iPhone. El acceso directo muestra un caballo de ajedrez. Si ya tenías uno, puede ser necesario eliminarlo y volver a añadirlo para actualizar el icono. La aplicación necesita conexión para Drive y no está preparada para funcionar sin conexión.

El workflow de GitHub Actions publica la rama `main` en GitHub Pages. En el repositorio `SwimPiii/PROGRAMA_ESTUDIO_AJEDREZ`, configura **Settings → Pages → Build and deployment → Source: GitHub Actions**. La dirección prevista es `https://swimpiii.github.io/PROGRAMA_ESTUDIO_AJEDREZ/` una vez publicado.

La base de datos PGN no se sube a GitHub. `basededatos.pgn` está excluido del repositorio por su tamaño.
