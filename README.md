# Estudio de ajedrez

Entrenador web adaptable a móviles con posiciones extraídas de partidas PGN y análisis local de Stockfish.

## Entrenar

1. Inicia sesión con una cuenta creada por el administrador y escribe tu nombre la primera vez; después se recuperan automáticamente la sesión guardada y el perfil de la cuenta. Sin sesión no se puede entrenar. Elige el tiempo por decisión, el número de ejercicios y las decisiones consecutivas por ejercicio (entre 1 y 50; por defecto, 1), y si quieres jugar con blancas, negras o ambos colores. El nombre no es una contraseña.
2. Se utiliza automáticamente la base compartida en Firebase, descargando bloques de partidas según se necesitan; requiere conexión. Opcionalmente, limita las posiciones a un intervalo de jugadas, por ejemplo `20-40`.
3. Cada cuenta tiene un único perfil y sincroniza su puntuación e historial en Firebase. Al configurarlo puedes importar una copia de un perfil local anterior del mismo navegador y origen sin borrar el original. Si la cuenta ya tenía un perfil, se conserva automáticamente; si tenía varios, elige una sola vez cuál usar: los demás permanecen almacenados, pero no se pueden seleccionar desde la aplicación. Usa el perfil en un solo dispositivo a la vez. Si falla la sincronización, conserva el navegador y reinténtala antes de continuar; si otro dispositivo ha cambiado el perfil, el borrador local se conserva y no se sobrescribe la nube. Los PGN locales no se envían a Firebase al importar o sincronizar el progreso: se sincronizan las posiciones y los resultados, pero la partida completa de un repaso puede no estar disponible en otro dispositivo o después de recargar. Los datos que solo estuvieran en Drive no aparecen automáticamente y no se modifican.
4. Empieza la sesión. En la posición inicial de cada ejercicio, evalúa primero la posición desde el punto de vista de las blancas; puedes dedicar a esa respuesta todo el tiempo que necesites. Después comienza el reloj de la jugada, que se reinicia en cada decisión. Para mover, toca origen y destino; las promociones son a dama. Si la jugada es correcta y quedan decisiones, Stockfish juega su mejor respuesta y continúa el ejercicio con una nueva posición, sin pedir otra evaluación. Un error o el tiempo agotado termina el ejercicio; también termina si la partida acaba en mate o tablas antes de llegar al número elegido. Al acabar se revela el resultado de la evaluación inicial y pulsa **Siguiente ejercicio**. Tras el último ejercicio se muestra el resumen; la pantalla inicial permite consultar el historial de sesiones terminadas y una gráfica del porcentaje de aciertos de las últimas 20. Si sales antes de acabar, se conservan las decisiones ya puntuadas, pero no se registra la evaluación de un ejercicio incompleto ni una sesión terminada.

La puntuación de evaluaciones es independiente de la de jugadas, empieza en 0 y nunca baja de 0. La respuesta exacta suma 2 puntos; elegir cualquiera de las dos ventajas del mismo color cuando Stockfish favorece a ese color suma 1; las demás respuestas restan 1. Para las blancas, Stockfish considera igualdad de −0,30 a +0,30, ligera ventaja blanca de +0,31 a +0,60 y ventaja blanca por encima de +0,60; para las negras, ligera ventaja de −0,31 a −0,60 y ventaja por debajo de −0,60. Un mate favorable cuenta como ventaja del color correspondiente. La evaluación utiliza la mejor línea calculada para la posición inicial. Se guarda y sincroniza al terminar el ejercicio, incluso si se falla la jugada o se agota el tiempo.

Stockfish analiza hasta tres alternativas durante 15 segundos y calcula la respuesta del rival durante otros 15 segundos cuando debe continuar la secuencia. Si la jugada elegida no está entre las alternativas, se analiza durante 10 segundos; el reloj se detiene durante estos análisis. Las valoraciones se muestran desde el lado que juega. Al terminar el ejercicio, las flechas verde, amarilla y naranja representan respectivamente la primera, segunda y tercera opción de la última decisión; si hay menos movimientos legales, se muestran los disponibles.

Se descartan las posiciones iniciales con una sola jugada disponible en la aplicación, así como las recapturas inmediatas evidentes: cuando la mejor jugada del motor captura en la misma casilla donde el rival acaba de capturar. Se prueban hasta ocho posiciones; si no se encuentra ninguna, amplía el intervalo y vuelve a intentarlo. En secuencias, estas jugadas se realizan automáticamente sin puntuarlas ni consumir una decisión, y el rival responde antes del siguiente turno. La aplicación promociona siempre a dama, por lo que las promociones a otras piezas no se cuentan como alternativas. Estas reglas no identifican todas las jugadas obvias; la regla de recaptura depende de la jugada anterior disponible en la partida. Los antiguos registros de repaso sin ese dato se conservan, pero no se proponen como repaso programado.

La puntuación inicial sigue siendo 1000 y se mantiene la puntuación ya ganada con el sistema anterior. La nueva puntuación se aplica a los ejercicios posteriores:

- Mejor jugada del motor, o una alternativa con una valoración entre −0,30 y +0,30 peones respecto a ella: **+12**.
- Una alternativa que pierde más de 0,30 y hasta 0,50 peones: **+1**. Si la posición sigue con al menos +2,00 peones de ventaja, también se acepta una pérdida de hasta 1,50 por **+1**. Si un análisis independiente valora la alternativa más de 0,30 por encima de la mejor opción inicial, recibe **+5**, como antes. Son aciertos.
- Jugada fuera de esos márgenes o que pierde un mate ganador: **−10**. Tiempo agotado: **−10**. Es una heurística basada en la valoración del motor, no una garantía de que la jugada sea correcta en todas las posiciones.
- Si ambas valoraciones son mates del mismo signo, una alternativa suma +5 si mantiene o mejora la distancia, +3 si la empeora hasta dos jugadas y +1 si la empeora más. Pasar de un mate en contra a una evaluación normal, o encontrar un mate a favor cuando la mejor línea no lo mostraba, suma +5.

Cada decisión se puntúa por separado. Un ejercicio solo cuenta como acierto si todas sus decisiones realizadas son correctas; si la partida termina antes en mate o tablas, cuenta como acierto cuando todas las decisiones realizadas lo fueron. El porcentaje de la sesión es el de ejercicios acertados, no el de jugadas individuales. Cada sesión terminada guarda aciertos, errores, tiempos agotados, mejores jugadas y variación de puntos. Las sesiones antiguas no pueden reconstruirse a partir del historial anterior.

Para reiniciar las estadísticas, inicia sesión y pulsa **Reiniciar estadísticas**. Tras confirmar, vuelve a 1000 puntos de jugadas y 0 de evaluación, y su historial, sesiones y posiciones pendientes dejan de mostrarse. En Firebase las generaciones anteriores permanecen almacenadas. La base, los demás usuarios y cualquier dato antiguo en Drive no se modifican.

Las posiciones falladas o no respondidas se guardan en el perfil elegido. Tras al menos diez ejercicios intermedios, pueden reaparecer ocasionalmente (5 % de probabilidad por ejercicio cuando hay alguna apta), respetando el color y el intervalo elegidos. Hay al menos diez ejercicios entre repasos programados; el sorteo normal también puede repetir posiciones, especialmente con bases pequeñas. Al acertar una posición deja de estar pendiente; si se vuelve a fallar, sigue pendiente. Las posiciones repetidas muestran un aviso. El historial anterior a esta función no incluye posiciones y no puede recuperarlas.

## Análisis libre

Al terminar un ejercicio, pulsa **Analizar posición** para explorar desde la última decisión. Stockfish analiza continuamente una sola línea y muestra la valoración desde la perspectiva de las blancas. Mueve piezas de ambos bandos para probar variantes; usa **Atrás** y **Adelante** para navegar por las jugadas. Al final de una variante, **Adelante** ejecuta la mejor jugada sugerida. Si haces otra jugada después de retroceder, se sustituye la continuación. El análisis no cambia la puntuación ni el historial.

## Ejecutar y publicar

Desde esta carpeta ejecuta `python -m http.server 5512` y abre `http://localhost:5512/`. Utiliza HTTP o HTTPS, no `file://`.

Para añadir la aplicación al móvil, abre la web publicada y elige **Añadir a pantalla de inicio** en Chrome para Android o en el menú **Compartir** de Safari para iPhone. El acceso directo muestra un caballo de ajedrez. Si ya tenías uno, puede ser necesario eliminarlo y volver a añadirlo para actualizar el icono. La aplicación no está preparada para funcionar sin conexión.

La aplicación utilizada está publicada en `https://app.ajedrez-posicional.workers.dev/` mediante Cloudflare Workers y protegida por Cloudflare Access. La rama `main` también se publica en GitHub Pages mediante GitHub Actions; esa publicación es independiente del despliegue en Cloudflare.

La base de datos PGN no se sube a GitHub. `basededatos.pgn` está excluido del repositorio por su tamaño.

El motor incluido corresponde a [Stockfish.js ddugovic-250718](https://github.com/lichess-org/stockfish.js/tree/ddugovic-250718), publicado bajo la GPLv3; la licencia se distribuye en `engine/COPYING.txt`.

## Base compartida

Las cuentas autenticadas pueden leer los bloques publicados en Firestore; solo los administradores autorizados pueden subirlos. Una cuenta autorizada puede guardar las partidas que recibe. El acceso a Firebase no convierte la web ni su código en privados.

Para publicar una base, inicia sesión con una cuenta administradora y abre `catalog-admin.html` en el mismo origen. La autorización se concede desde la consola de Firestore creando un documento `catalog_admin/{UID}`; los usuarios normales no pueden crearlo ni modificarlo desde la aplicación. Selecciona el PGN UTF-8 y espera a que se confirme la publicación. Se ignora cualquier texto anterior a la primera cabecera PGN de la copia publicada, sin modificar el original. La base anterior no se sustituye hasta que todos los bloques estén subidos. Si se interrumpe, vuelve a elegir el mismo archivo para reintentar o comprobar la publicación.

Las versiones anteriores y las subidas incompletas permanecen en Firestore: ocupan espacio y deben gestionarse desde la consola. No elimines una versión que puedan seguir usando sesiones activas. La base y el progreso comparten la cuota gratuita de Firestore; al agotarla pueden dejar de funcionar hasta que se renueve o se amplíe el plan. Consulta los límites vigentes en la [documentación de Firebase](https://firebase.google.com/docs/firestore/quotas).
