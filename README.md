# Estudio de ajedrez

Entrenador web adaptable a móviles con posiciones extraídas de partidas PGN y análisis local de Stockfish.

## Entrenar

1. Introduce un usuario, el tiempo por decisión, el número de ejercicios y las decisiones consecutivas por ejercicio (entre 1 y 50; por defecto, 1). Elige jugar con blancas, negras o ambos colores al azar. Cada nombre identifica un historial; no es una contraseña.
2. Selecciona una base de partidas PGN local. Opcionalmente, limita las posiciones a un intervalo de jugadas, por ejemplo `20-40`. Si el navegador lo permite, se recuerda el archivo y puede solicitar permiso para abrirlo de nuevo. En otros navegadores se guarda una copia local; si no hay espacio o el almacenamiento está bloqueado, se informa y tendrás que seleccionarlo otra vez. El navegador no permite recuperar una ruta arbitraria sin permiso. La copia guardada no refleja cambios posteriores en el archivo original: selecciónalo de nuevo para actualizarla.
3. El progreso y el historial de cada usuario se guardan únicamente en el almacenamiento local de ese navegador y dispositivo. Si borras sus datos, pierdes ese historial; no se sincroniza entre dispositivos. Los datos que solo estuvieran en Drive no aparecen automáticamente y no se modifican.
4. Empieza la sesión. El reloj comienza después del análisis y se reinicia en cada decisión. Para mover, toca origen y destino; las promociones son a dama. Si la jugada es correcta y quedan decisiones, Stockfish juega su mejor respuesta y continúa el ejercicio con una nueva posición. Un error o el tiempo agotado termina el ejercicio; también termina si la partida acaba en mate o tablas antes de llegar al número elegido. Al acabar, pulsa **Siguiente ejercicio**. Tras el último ejercicio se muestra el resumen; la pantalla inicial permite consultar el historial de sesiones terminadas y una gráfica del porcentaje de aciertos de las últimas 20. Si sales antes de acabar, se conservan las decisiones ya puntuadas, pero no se registra una sesión terminada.

Stockfish analiza hasta tres alternativas durante 15 segundos y calcula la respuesta del rival durante otros 15 segundos cuando debe continuar la secuencia. Si la jugada elegida no está entre las alternativas, se analiza durante 10 segundos; el reloj se detiene durante estos análisis. Las valoraciones se muestran desde el lado que juega. Al terminar el ejercicio, las flechas verde, amarilla y naranja representan respectivamente la primera, segunda y tercera opción de la última decisión; si hay menos movimientos legales, se muestran los disponibles.

Para evitar recapturas inmediatas evidentes, se descarta una posición inicial si la mejor jugada del motor captura en la misma casilla donde el rival acaba de capturar. Se prueban hasta ocho posiciones; si no se encuentra ninguna, amplía el intervalo o usa otra base. En secuencias, esas recapturas las juega automáticamente el motor sin puntuarlas ni consumir una decisión, y el rival responde antes del siguiente turno. Esta regla no identifica todas las jugadas obvias y depende de la jugada anterior disponible en la partida. Los antiguos registros de repaso sin ese dato se conservan, pero no se proponen como repaso programado.

La puntuación inicial sigue siendo 1000 y se mantiene la puntuación ya ganada con el sistema anterior. La nueva puntuación se aplica a los ejercicios posteriores:

- Mejor jugada del motor: **+12**.
- Otra jugada a una distancia de hasta 0,10 peones de la mejor: **+5**; hasta 0,25: **+3**; hasta 0,50: **+1**. Si la posición sigue con al menos +2,00 peones de ventaja, también se acepta una pérdida de hasta 1,50 por **+1**. Son aciertos.
- Jugada fuera de esos márgenes o que pierde un mate ganador: **−10**. Tiempo agotado: **−10**. Es una heurística basada en la valoración del motor, no una garantía de que la jugada sea correcta en todas las posiciones.
- Si ambas valoraciones son mates del mismo signo, una alternativa suma +5 si mantiene o mejora la distancia, +3 si la empeora hasta dos jugadas y +1 si la empeora más. Pasar de un mate en contra a una evaluación normal, o encontrar un mate a favor cuando la mejor línea no lo mostraba, suma +5.

Cada decisión se puntúa por separado. Un ejercicio solo cuenta como acierto si todas sus decisiones realizadas son correctas; si la partida termina antes en mate o tablas, cuenta como acierto cuando todas las decisiones realizadas lo fueron. El porcentaje de la sesión es el de ejercicios acertados, no el de jugadas individuales. Cada sesión terminada guarda aciertos, errores, tiempos agotados, mejores jugadas y variación de puntos. Las sesiones antiguas no pueden reconstruirse a partir del historial anterior.

Para reiniciar un usuario, escribe su nombre y pulsa **Reiniciar estadísticas**. Tras confirmar, vuelve a 1000 puntos y se eliminan su historial, sesiones y posiciones pendientes en este navegador; el PGN, los demás usuarios y cualquier dato antiguo en Drive no se modifican.

Las posiciones falladas o no respondidas se guardan localmente. Tras al menos diez ejercicios intermedios, pueden reaparecer ocasionalmente (5 % de probabilidad por ejercicio cuando hay alguna apta), respetando el color y el intervalo elegidos. Hay al menos diez ejercicios entre repasos programados; el sorteo normal también puede repetir posiciones, especialmente con bases pequeñas. Al acertar una posición deja de estar pendiente; si se vuelve a fallar, sigue pendiente. Las posiciones repetidas muestran un aviso. El historial anterior a esta función no incluye posiciones y no puede recuperarlas.

## Análisis libre

Al terminar un ejercicio, pulsa **Analizar posición** para explorar desde la última decisión. Stockfish analiza continuamente una sola línea y muestra la valoración desde la perspectiva de las blancas. Mueve piezas de ambos bandos para probar variantes; usa **Atrás** y **Adelante** para navegar por las jugadas. Al final de una variante, **Adelante** ejecuta la mejor jugada sugerida. Si haces otra jugada después de retroceder, se sustituye la continuación. El análisis no cambia la puntuación ni el historial.

## Ejecutar y publicar

Desde esta carpeta ejecuta `python -m http.server 5512` y abre `http://localhost:5512/`. Utiliza HTTP o HTTPS, no `file://`.

Para añadir la aplicación al móvil, abre la web publicada y elige **Añadir a pantalla de inicio** en Chrome para Android o en el menú **Compartir** de Safari para iPhone. El acceso directo muestra un caballo de ajedrez. Si ya tenías uno, puede ser necesario eliminarlo y volver a añadirlo para actualizar el icono. La aplicación no está preparada para funcionar sin conexión.

El workflow de GitHub Actions publica la rama `main` en GitHub Pages. En el repositorio `SwimPiii/PROGRAMA_ESTUDIO_AJEDREZ`, configura **Settings → Pages → Build and deployment → Source: GitHub Actions**. La dirección prevista es `https://swimpiii.github.io/PROGRAMA_ESTUDIO_AJEDREZ/` una vez publicado.

La base de datos PGN no se sube a GitHub. `basededatos.pgn` está excluido del repositorio por su tamaño.
