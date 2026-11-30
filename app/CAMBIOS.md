# Parkium · mejoras sobre la app original

Base: `../../Parkium/index.html` (el repo). Se mantienen el diseño oscuro, las pantallas (Inicio, Mapa, Reservas, Perfil), el login y los modales.

## Errores corregidos
- **La reserva se creaba en otro recinto.** Antes se elegía un mall, pero se reservaba la primera plaza libre de Mall Plaza Maule. Ahora se reserva exactamente la plaza y el recinto elegidos.
- **El temporizador partía siempre desde las 9:30.** Ahora corre desde la llegada real, detectada por la cámara.
- **Los cupos de los ~80 malls eran números fijos en el código.** Ahora solo aparecen recintos conectados y sus cupos se actualizan en vivo.
- **El mapa no mostraba calles.** CARTO ahora pide llave; se cambió por OpenStreetMap, oscurecido para mantener el estilo.
- **El login se borraba en cada recarga.** Ahora la sesión se recuerda.
- **Los resultados del buscador quedaban fuera de la pantalla** (bajo el plano, en el celular). Ahora suben justo bajo el buscador mientras hay una búsqueda.
- **Los cambios de la app tardaban en llegar al celular**: el navegador entregaba su copia guardada. Ahora el service worker siempre pregunta al servidor si hay una versión nueva. (Corregido además un error de ese arreglo: al abrir una página directo se entregaba siempre la copia guardada.)
- **El panel quedaba trabado si había una sesión de conductor abierta** en el mismo navegador: ocultaba el correo y la contraseña, y el botón no hacía nada. Ahora avisa qué sesión está abierta y pide la cuenta de administración.
- **En recintos gratis el adelanto se explicaba mal** ("se descuenta de lo que pagues al salir", pero no hay nada que pagar). Ahora dice que es el valor de guardar la plaza y que al salir no se cobra nada. La reserva activa y el mensaje al terminar también lo dicen así, y el historial muestra lo pagado de verdad ("Pagado $500"), no "Total $0".
- **El mapa a veces se veía como un cuadro chico en el centro.** La animación del primer encuadre quedaba a medio camino. Ahora el primer encuadre es directo y el mapa se reajusta cuando cambia su tamaño.
- **Elementos que se salían de la pantalla en el celular**: los filtros del mapa (ahora se deslizan de lado), la leyenda de plazas en la reserva y los botones de cada cámara en el panel (ahora pasan a una segunda línea).
- **En la pantalla de entrada, el nombre del nivel tapaba la barra.** Ahora el nombre se acorta y la barra tiene su propio espacio.
- **Había datos inventados de ejemplo**: reservas de muestra, "Diego Torres", "3.5 h ahorradas" y una calificación con estrellas. Se quitaron.

## Mejoras
- **Buscador de recinto o ciudad** en Inicio. Por ejemplo, "Curicó" muestra sus recintos; al tocar uno se ve su plano.
- **Mapa de espacios exacto por nivel**: cada plaza en su posición real (en metros), con pasillos, sentido de tránsito, rampas, ascensor, columnas, entrada y salida. Mantiene el dibujo original de autos y plazas. También marca plazas accesibles, eléctricas y familiares, y muestra "Tu plaza".
- **Datos en vivo**: la lista, el plano, las estadísticas y el mapa se actualizan solos cuando una cámara detecta un cambio. El aviso de demanda es real (antes decía siempre "Alta demanda en zona central").
- **Reserva con cuenta y adelanto**:
  1. Eliges el recinto.
  2. Te asignamos la plaza más cercana a la entrada, o la que elegiste en el plano, y eliges en cuánto tiempo llegas (15, 20 o 30 min).
  3. Pagas el adelanto con Oneclick (un toque) o Webpay Plus.
- **Ciclo completo de la reserva**:
  - Cuenta regresiva para llegar, con barra de tiempo.
  - La llegada la detecta la cámara (en la demo hay un botón para simularla).
  - Consumo en vivo menos el adelanto.
  - "Terminar y salir".
  - Cancelación sin costo durante los primeros 2 minutos.
  - Historial.
- **Avisos**: 5 minutos antes de que venza la reserva y cuando el recinto está por cerrar (notificación del celular si se da permiso).
- **Métodos de pago**: se inscribe una tarjeta con Oneclick. Ya no se escriben números de tarjeta en la app.
- **Ruta real por calles** (OSRM) con tiempo estimado, y enlaces a Google Maps y Waze.
- **App instalable en el celular (PWA)**: manifest, íconos del logo y funcionamiento sin conexión.

## Panel del recinto (`panel.html`)
Lo usa el administrador del mall, con el mismo estilo que la app. Se abre desde **Perfil → Panel del recinto**.
- **En vivo**: plazas, libres, ocupadas, reservadas y % de ocupación; barra por nivel; el mismo mapa de espacios de la app; y la actividad de las cámaras (cada cambio, con su origen: cámara real, simulada o manual).
- **Corrección manual**: al tocar una plaza puedes marcarla libre u ocupada (por si la cámara se equivoca o mientras se calibra).
- **Cámaras**: conectar o desconectar el detector, su estado (nivel, zonas, último dato), las cámaras por nivel (real, simulada o detenida) y el simulador.
- **Reservas**: las que van en camino, las estacionadas, las totales y lo cobrado, con la tabla del recinto.
- **Ajustes**: tarifa, adelanto, horario, si acepta reservas y si es techado. Los cambios se ven al instante en la app.

- **Plano** (editor): cada recinto dibuja su estacionamiento nivel por nivel, en metros. Puedes:
  - Agregar filas de plazas, pasillos, rampas, entrada, salida, ascensor, escalera y columnas.
  - Arrastrar para mover (Shift+clic elige varios) y ajustar con las flechas.
  - Editar el código y el tipo de cada plaza (accesible, eléctrica, familiar o moto), renumerar una fila, duplicar o borrar.
  - Crear o eliminar niveles.

  Al guardar, el plano nuevo aparece en la app y en la pantalla. Los códigos de plaza son los mismos que se usan en el detector.

## Pantalla de entrada (`pantalla.html?centro=…`)
Para un televisor en la entrada del estacionamiento:
- Muestra en grande los cupos libres totales y por nivel, con la indicación para llegar a cada uno ("Siga derecho", "Rampa vía N2").
- Muestra la tarifa, si los datos vienen de la cámara real o de la simulación, y "LLENO" o "CERRADO" cuando corresponde.
- Con doble clic entra en pantalla completa.
- Se abre desde el panel con **Pantalla de entrada**.

## Detector de cámaras conectado
- `detector/puente.py` (sin dependencias): un puente local en `http://127.0.0.1:8765` que transmite en vivo (Server-Sent Events) lo que detecta la cámara a la app y al panel.
- `detector/parkium.py` ahora:
  - Asocia cada zona dibujada a una plaza del plano (por ejemplo, A4; "A-05" se entiende como A5).
  - Informa un cambio solo si se mantiene 2 s (evita parpadeos).
  - Acepta `--centro`, `--nivel`, `--cam`, `--video` y `--rtsp`.
- Los niveles que cubre una cámara real dejan de simularse.
- La clave de MySQL ya no está en el código (variable `PARKIUM_DB_PASS`).

Para usarlo:
1. Instala las dependencias (`pip install ultralytics opencv-python Pillow`).
2. En `app/detector` corre: `python parkium.py --centro mall-curico --nivel N1 --cam 0`.
3. Dibuja las zonas y escribe el código de cada plaza.
4. En el panel, ve a **Cámaras → Conectar detector**.

Para probar sin cámara:
1. Corre `python puente.py --centro mall-curico --nivel N1`.
2. Conecta el detector en el panel.
3. Envía un cambio con:
   `curl -X POST http://127.0.0.1:8765/reportar -d "{\"centro_id\":\"mall-curico\",\"nivel\":\"N1\",\"cambios\":[{\"plaza\":\"A4\",\"estado\":\"ocupada\"}]}"`

## Base de datos real (Supabase) · 27 oct 2026
La app ahora funciona con una base de datos de verdad y deja el modo demo como respaldo automático.
- **Ambientes** (`js/config.js`): si la página se abre en `localhost`, usa **Supabase local** (pruebas). En cualquier otro lugar usa **producción**, que por ahora está vacía, así que corre en modo demo. Si Supabase no responde, la app cae sola al modo demo, casi al instante. Con `?modo=demo` se fuerza la demo para presentar; con `?modo=auto` se vuelve al modo normal.
- **Motor Supabase** (`js/store-supabase.js`): tiene la misma interfaz que el motor demo, así que la app, el panel y la pantalla no cambiaron su lógica. Los cupos se actualizan en vivo con el tiempo real de Supabase.
- **Reglas en el servidor** (`../supabase/migrations`), aplicadas con funciones de la base:
  - reservar (atómico: si dos personas reservan la misma plaza, solo una gana);
  - cancelar con reembolso dentro de 2 minutos;
  - terminar (minutos × tarifa, menos el adelanto);
  - la llegada que detecta la cámara activa la reserva;
  - las reservas vencen cada minuto (pg_cron).
- **Permisos (RLS):**
  - cada conductor ve solo lo suyo;
  - cada administrador ve solo su recinto;
  - el público solo ve la disponibilidad.
- **Recintos y planos** (`../supabase/seed.sql`): se generan desde `js/seed.js` con `npm run seed`.
- **Pagos reales de prueba** (`../supabase/functions/transbank`), en el ambiente de integración de Transbank:
  - Webpay Plus y Oneclick Mall;
  - la anulación del adelanto cuando corresponde reembolso.
  
  Solo el servidor confirma pagos. `js/pagos.js` usa Transbank únicamente si el motor Supabase quedó funcionando.
- **Panel con cuenta**: con Supabase solo entran las cuentas que están en `centro_administradores`, y cada una ve solo sus recintos. En modo demo todo sigue igual, con el aviso de demostración. También muestra los errores al guardar el plano o los ajustes.
- **Detector a la nube**: `detector/puente.py` también envía cada cambio a la base (`reportar_ocupacion`) si existen `PARKIUM_SUPABASE_URL`, `PARKIUM_SUPABASE_ANON` y `PARKIUM_TOKEN_CAMARA`. Si la conexión se corta, guarda los cambios y reintenta. Sin esas variables funciona como antes.
- **Pruebas automáticas**:
  - `npm test`: 15 pruebas de las reglas del modo demo (reserva doble, vencimiento, cobro final menos el adelanto, reembolso en los primeros 2 minutos…), sin dependencias.
  - `npm run test:base`: 29 pruebas contra la base local.
- Se quitó el modo Supabase antiguo de `parkium-api.js` (apuntaba a un proyecto que ya no existe). `parkium_03_permisos.sql` quedó obsoleto: los permisos nuevos están en `supabase/migrations`.

Instrucciones paso a paso: `../supabase/README.md`. Lista de verificación: `../PRUEBAS ANTES DE SUBIR.md`.

## Ronda 1 de mejoras · 27 oct 2026
- **El "En vivo" ahora es verdad.** Antes, si el celular se bloqueaba o perdía la señal, la app seguía diciendo "En vivo" con cupos viejos. Ahora:
  - un vigilante revisa la conexión real cada 5 s y reconecta sola; al volver, abre un canal nuevo y relee todo;
  - al volver a la app después de 10 s en segundo plano, o al recuperar internet, relee los cupos;
  - mientras está cortada, una franja dice "Sin conexión" o "Reconectando…", con la hora de la última actualización y un botón **Reintentar**. La etiqueta cambia a "⚠ Sin actualizar";
  - lo mismo se ve en la pantalla de entrada y en el panel.

  Probado con la base real: un cambio hecho durante un corte aparece 7 s después, y los siguientes llegan al instante.
- **Barra de navegación abajo en el celular** (Inicio, Mapa, Reservas y Perfil, con íconos propios). El título repetido de arriba se oculta en el celular.
- **Reservar desde el recinto:** cada recinto de la lista tiene su botón "Reservar", que abre la reserva directo en el paso de la plaza. El botón "Reservar" de Inicio usa el recinto que estás mirando; si está cerrado o lleno, avisa y abre la lista para elegir otro.
- **Ciudad y recinto coherentes:** al elegir un recinto, la ciudad de arriba cambia a la suya. Al cambiar de ciudad, se muestra un recinto de esa ciudad. La ciudad elegida se recuerda.
- **Accesibilidad:**
  - todos los botones se pueden usar con teclado (Tab + Enter o Espacio);
  - los botones con solo un ícono tienen nombre para los lectores de pantalla;
  - se ve el foco;
  - los modales se anuncian como ventanas, retienen el foco y lo devuelven al cerrarse;
  - los avisos se leen en voz alta.
- **Áreas de toque de al menos 40 px:** cómo llegar, volver, cerrar y las pestañas de nivel.
- **Avisos:** uno nuevo ya no se corta antes de tiempo por el anterior, y los avisos largos duran más.

## Ronda 2 de mejoras · 27 oct 2026
- **Íconos propios:** los emojis del menú, los botones, el perfil y los recintos (🏬 🛒 🎓 🧭 📍…) se reemplazaron por íconos de un mismo trazo, que se ven igual en todos los teléfonos. Siguen el color de la marca. Las traducciones siguen funcionando: el emoji del texto traducido se quita solo.
- **Inicio más claro:**
  - Las 4 tarjetas de números (total, disponibles, ocupados y %) se juntaron en un solo resumen. Muestra en grande las **plazas libres ahora**, y abajo el recinto, el total y las ocupadas, con el anillo de ocupación.
  - El aviso ya no repite el número: dice qué significa ("Buena disponibilidad en este momento" o "Alta demanda: conviene reservar antes de ir").
  - En el celular, primero va la lista de recintos y después el plano del recinto elegido.
- **Plano con zoom:** botones − / nivel completo / + sobre el plano. En el celular parte acercado para poder tocar las plazas, y "nivel completo" lo muestra entero. Al hacer zoom se mantiene centrado lo que se estaba mirando.
- **Perfil ordenado:**
  - "Editar perfil" aparece una sola vez.
  - "Cerrar sesión" pasó al final, como una opción más.
  - La fila "Idioma", que no hacía nada, ahora tiene su selector.
- **Animaciones** (cortas y con propósito; se apagan si el teléfono tiene activado "reducir movimiento"):
  - las pantallas entran con un desvanecido suave;
  - los modales y el detalle de plaza suben al abrirse;
  - los pasos de la reserva se deslizan hacia adelante o hacia atrás;
  - **una plaza que cambia en vivo destella** en el plano, y el número de libres cuenta hasta el valor nuevo: así se nota que es en vivo;
  - esqueleto de carga en el resumen mientras llegan los datos;
  - al pagar se dibuja un check de **"Pago aprobado"**;
  - los botones y las tarjetas se hunden levemente al tocarlos.

## Ronda 3 de mejoras (por dentro) · 27 oct 2026
- **Tiempo real solo de lo que se mira.** Antes, cada teléfono recibía cada cambio de cada plaza de todos los recintos del país. Ahora recibe en vivo solo:
  - los recintos de su ciudad;
  - el recinto elegido;
  - el de su reserva en curso;
  - los resultados del buscador.

  El panel y la pantalla de entrada reciben solo su recinto. Al cambiar de ciudad, los datos se releen y el canal se reabre con el filtro nuevo, sin mostrar el aviso de corte. Probado con la base: un cambio de UTalca no llega mientras se mira Curicó, y llega en unos 300 ms al pasar a Talca.
- **Mapa y Supabase dentro de la app:** Leaflet 1.9.4 (`vendor/leaflet`, verificado con la firma SRI oficial) y supabase-js 2.45.4 (`vendor/supabase`) ya no se descargan de unpkg o jsdelivr en cada visita. Funcionan sin internet (PWA) y no dependen de un servidor externo.
- **index.html separado**, de 186 KB a 42 KB, sin cambios de comportamiento:
  - `css/app.css`: estilos;
  - `js/i18n.js`: textos por idioma;
  - `js/app.js`: el código de la app.
- **Pagos: CORS limitado.** La función `transbank` respondía a llamadas de cualquier sitio (`*`). Ahora solo acepta las páginas de `PARKIUM_ORIGENES`, las mismas a las que permite volver.

  Nota: en local, Kong (la puerta de entrada de Supabase) agrega su propio `*`. En la nube, cada función maneja su CORS, así que ahí sí aplica.
- **Escape cierra el menú lateral** y devuelve el foco al botón del menú. Lo encontraron las pruebas nuevas.
- **Pruebas de punta a punta** (`npm run test:e2e`, Playwright con el Edge del computador, en tamaño celular). Son 6 recorridos:
  1. Buscar, reservar desde la fila, pagar, llegar y salir (con "Pagado $…" en el historial).
  2. Barra inferior y ciudad coherente con el recinto.
  3. Zoom del plano.
  4. Teclado y modales accesibles.
  5. Con la base local: aviso de "Sin conexión" al cortar internet y "Conectado de nuevo" al volver.
  6. Con la base local: foco del tiempo real por ciudad.

  Las dos con base se saltan solas si Supabase no está encendido.

## Ronda 4: datos en la base, perfil, panel y mapeo · 27 oct 2026
- **Los datos del usuario quedan en la base, no en el navegador:**
  - la foto de perfil va a Supabase Storage;
  - las notificaciones, la ciudad, el recinto y el idioma quedan en el perfil (te siguen a cualquier dispositivo);
  - las escrituras van en fila, para que no se pisen.

  Si la base no responde, la app ya **no** se pasa en silencio al modo demo: muestra «No hay conexión con la base de datos», con Reintentar y la opción de entrar a la demo.
- **Perfil completo:**
  - **RUT** (con dígito verificador) y **número de documento**: obligatorios al registrarse y para reservar. La base lo exige: sin ellos no se puede reservar;
  - datos opcionales: teléfono, comuna, fecha de nacimiento y la marca, modelo y color del vehículo;
  - el RUT no se repite entre cuentas;
  - **privacidad:** el administrador del recinto ve nombre, correo y patente de quien reserva, pero no su RUT, documento, fecha de nacimiento ni teléfono.
- **Panel · Cámaras:**
  - agregar, editar, activar o desactivar y eliminar cámaras;
  - elegir el nivel y las plazas que cubre cada una (por ejemplo, «A1-A12, B3»);
  - generar el token desde el panel: se muestra una sola vez, con el comando listo para copiar;
  - estado en línea / sin señal, y resumen de plazas cubiertas.
- **Panel · Analíticas y ganancias:**
  - ingresos (adelantos y saldos), **ganancia del recinto** (lo cobrado menos la comisión de Parkium: 2 % con piso de $110), reservas, no-show, estadía promedio, ocupación promedio y peak;
  - gráficos de ingresos por día y de ocupación por hora, cómo terminaron las reservas y plazas más usadas;
  - períodos Hoy, 7 días, 30 días y Este mes, y exportación a CSV.

  El historial de ocupación se guarda solo cada 10 minutos (pg_cron). Para probar, `supabase/datos-prueba-analiticas.sql` carga 30 días **simulados** en UTalca y Mall Curicó (solo en la base local).
- **Mapeo de estacionamientos:**
  - **plazas en diagonal** (60° o 45°, hacia uno u otro lado): al aplicarlo, la fila se reacomoda sola (3,54 m por plaza a 45°);
  - **bloques** (locales, jardines, muros) para dar la forma real del edificio;
  - **foto de fondo** por nivel, para calcar el plano real (transparencia, ancho y posición ajustables);
  - **cámaras sobre el plano:** se arrastran a su lugar, y al elegirlas se marcan las plazas que cubren;
  - **mapa de la ciudad:** en Ajustes, el admin dibuja el **contorno** del estacionamiento y sus **entradas de autos y peatonales**. La app las muestra y la ruta lleva a la entrada de autos, no al centro del edificio.
- **Recintos reales (OpenStreetMap):**
  - se corrigieron las direcciones y ubicaciones de 6 recintos. Mall Plaza Maule estaba a ~1,5 km del lugar real;
  - se agregaron 10 recintos reales como **«Próximamente»**: Jumbo Talca, Mall Go Florida, Paseo Las Rastras, Hospital Regional de Talca, UCM, Mall Valle Curicó, Tottus Curicó, Hospital de Curicó, Sodimac Linares y Líder Linares.

  Los «Próximamente» se ven con su dirección real, pero sin cupos, tarifa ni reservas inventados, hasta que instalen cámaras y dibujen su plano.

  **Plaza Linares no aparece en OpenStreetMap: hay que confirmar que exista.**
- **Pruebas:** 15 de reglas, 38 de la base (perfil, privacidad, cámaras y analíticas) y 7 de punta a punta (incluido el registro con RUT).

## Ronda 5: privacidad, cuenta y límites contra el abuso · 1 nov 2026
- **Política de privacidad** (`privacidad.html`, versión 2026-10-27). Es un **borrador para revisar con un abogado**, escrito según las leyes 19.628 y 21.719. Explica qué datos se piden y para qué, quién los ve, cuánto tiempo se guardan y cómo ejercer los derechos.
  - Al registrarse hay que **aceptarla** (casilla obligatoria). La base guarda la fecha y la versión aceptada.
  - Las cuentas que no la han aceptado (o si cambia la versión) la ven al entrar. Si no la aceptan, se cierra la sesión.
- **Recuperar contraseña:** «¿Olvidaste tu contraseña?» en el inicio.
  - Llega un correo; el enlace abre «Crea tu contraseña nueva» y deja la sesión iniciada.
  - El mensaje es el mismo exista o no la cuenta, para no revelar qué correos están registrados.
  - En local, los correos llegan a Mailpit: http://127.0.0.1:54324.
- **Perfil → Privacidad y cuenta:**
  - **Tu historial de reservas:** reservas de hoy y no-show de los últimos 30 días, o el motivo del bloqueo y la hora en que termina.
  - **Cambiar contraseña.**
  - **Descargar mis datos:** un archivo JSON con el perfil, las reservas, los pagos (sin datos de Transbank) y las tarjetas (marca y últimos 4).
  - **Eliminar mi cuenta:** hay que escribir ELIMINAR. No se puede con una reserva en curso. Da de baja las tarjetas en Oneclick y borra la foto, el perfil y las preferencias. Las reservas y los pagos **se conservan sin dueño** (registro contable).
- **Límites contra el abuso** (en la base y también en la demo):
  - máximo **6 reservas por día**;
  - **3 reservas sin pagar en una hora** → 1 hora sin reservar;
  - **3 no-show en 30 días** → **7 días** sin reservar.

  La app avisa antes de abrir la reserva, y la base igual lo exige.
- **Pruebas:** 17 de reglas, 44 de la base (incluye el consentimiento, descargar mis datos, ambos bloqueos, los no-show viejos que ya no cuentan y eliminar la cuenta) y 7 de punta a punta (incluye que sin aceptar la política no se crea la cuenta).

## Ronda 6: guía dentro del estacionamiento y alertas del recinto · 1 nov 2026
- **Guía hasta la plaza** (`js/guia.js`). Calcula el camino por los pasillos, las entradas y las rampas del plano (búsqueda A* en una grilla de 0,5 m), sin pasar por encima de otras plazas.
  - Si la plaza está en otro nivel, la guía tiene dos tramos: de la entrada a la rampa, y de la rampa a la plaza.
  - Muestra el plano con el camino dibujado (línea animada, punto de partida y meta) y los pasos: «Avanza 66 m por el pasillo», «Gira a la derecha», «Sube por la rampa hasta el nivel N2», «Tu plaza B7 queda a la izquierda».
  - Se abre con **«Cómo llegar a la plaza»** (reserva confirmada) y con **«Cómo llegar a esta plaza»** (detalle de una plaza libre).
- **«¿Dónde dejé mi auto?»** aparece con la reserva en uso. Traza el camino a pie desde el ascensor o la escalera del nivel donde quedó el auto.
- **Planos corregidos:** en UTalca, Líder Curicó y Sodimac Curicó los dos pasillos no estaban unidos, y la mitad de las plazas quedaba sin salida. Se agregó la calzada del fondo que los une. Las plazas y sus códigos no cambian. Ya está aplicado en la base local y en `seed.sql`.
- **Alertas operativas del recinto** (migración `20261027001000_alertas.sql`):
  - **Cámara sin señal:** urgente.
  - **Ocupación sobre el umbral:** aviso; urgente si está lleno.
  - **Auto demasiadas horas en la misma plaza:** posible abandono.
  - `pg_cron` las revisa **cada minuto**. Se abren solas, se actualizan y **se cierran solas** cuando el problema se resuelve.
  - Solo las ve el admin de ese recinto (RLS) y le llegan en tiempo real.
- **Panel → Alertas:**
  - Vista con contador en el menú, filtro «Abiertas / Últimas 24 h» y «Marcar revisada» (una o todas).
  - Franja roja arriba de «En vivo» cuando hay alertas sin revisar.
  - Aviso del navegador para las urgentes nuevas, si se activa «Avisarme en este computador».
- **Panel → Ajustes → Alertas:** los umbrales de cada recinto.
  - Ocupación: 90 %, entre 50 y 100.
  - Minutos sin señal: 10, entre 2 y 1440.
  - Horas en la misma plaza: 8, entre 1 y 72.
  - La base rechaza valores fuera de rango.
- **Falta para avisar por correo o WhatsApp:** un proveedor externo (por ejemplo Resend o la API de WhatsApp Business) y su clave en el servidor. Hoy los avisos llegan al panel y al navegador mientras el panel está abierto.
- **Pruebas:**
  - **19 de reglas.** Incluyen alertas en la demo y la guía hacia 1 de cada 7 plazas de los 7 recintos, en auto y a pie, comprobando que el camino nunca sale de los pasillos.
  - **47 de la base.** Incluyen alertas por recinto, quién puede marcarlas, que se cierran solas, los umbrales y `pg_cron`.
  - **8 de punta a punta.** Incluyen la guía con cambio de nivel.

## Liquidación mensual del recinto · 1 nov 2026
- **Panel → Liquidación** (migración `20261027001100_liquidacion.sql`, función `liquidacion_centro`). Muestra lo que se le debe transferir al recinto por cada mes:
  - **cobrado por Transbank**, separado en adelantos y saldos al salir;
  - **menos los reembolsos** a conductores;
  - **menos la comisión de Parkium**: 2 % de lo pagado por cada reserva, con un mínimo de $110. Las reservas reembolsadas no pagan comisión;
  - **= neto a transferir al recinto**.
- **Cómo se cuenta (criterio de caja, hora de Chile):**
  - Cada pago cuenta el día en que se cobró.
  - Un reembolso cuenta el día en que se devolvió.
  - La comisión cuenta el día del primer pago de la reserva.
- **Por mes:** se elige uno de los últimos 12, y por defecto se abre el último mes cerrado. El mes en curso aparece como «cifras provisorias».
- **Detalle por día** con totales, y **lista de pagos del mes**: fecha, reserva, plaza, tipo, medio, autorización y estado. No incluye datos de las personas.
- **Exportar CSV** (para contabilidad) e **Imprimir o guardar PDF**. La hoja impresa sale en blanco, sin el menú.
- **Quién la ve:** solo el admin de ese recinto. La base lo exige.
- **Qué no incluye:** la comisión que cobra Transbank. No reemplaza a la factura.
- **En la demo** se calcula con las mismas reglas, sobre los pagos hechos en ese navegador.
- **Pruebas:**
  - 20 de reglas: la liquidación cuadra con adelanto, saldo y un reembolso.
  - 48 de la base: cobrado − reembolsos − comisión = neto, la suma por día, sin datos internos en el detalle, y que solo la ve el admin.
  - 8 de punta a punta.

## Cargo por servicio que paga el conductor · 1 nov 2026
- **Antes:** Parkium le descontaba al recinto una comisión del 2 % con un mínimo de $110 por reserva.
  - En la práctica siempre se cobraba el mínimo: el 2 % solo lo supera un ticket de más de $5.500.
  - En Mall Curicó eso era el 8,5 % de lo cobrado.
  - En UTalca (gratis, adelanto de $500) era el 22 %.
- **Ahora** el conductor paga los $110 aparte, como **servicio Parkium**, y el recinto recibe el 100 % de su adelanto y de su tarifa (migración `20261027001200_cargo_servicio.sql`).
  - **Al reservar** se ve el desglose: adelanto (va al recinto) + servicio Parkium = total a pagar. Transbank cobra el total. Lo probé con Webpay de integración: muestra $1.110 en Mall Curicó.
  - **Si cancela en los primeros 5 minutos** se devuelve todo (antes eran 2; migración `20261027001300_cancelar_5_minutos.sql`).
  - **Si no llega**, el adelanto queda para el recinto y el servicio para Parkium.
  - **El monto lo define Parkium** por recinto (`centros.cargo_servicio`, $110 por defecto). El admin del recinto no lo puede cambiar.
  - **Cada reserva guarda el cargo** que tenía al crearse. Si el recinto no cobra adelanto, no hay cargo.
- **Liquidación:** neto = cobrado para el recinto − reembolsos. El servicio Parkium aparece aparte, como lo que pagaron los conductores, y no se descuenta.
- **Analíticas:** la «Ganancia del recinto» ya no descuenta comisión.
- **Datos simulados:** quedaron con el modelo nuevo, en `datos-prueba-analiticas.sql` y en la base local.
- **El informe no cambia:** sigue diciendo que en cada reserva se cobran $110 (≈ $41 MM al año); ahora los paga el conductor.
- **Pruebas:** 20 de reglas, 48 de la base (incluye que la reserva guarda el cargo y que la liquidación cuadra con él) y 8 de punta a punta.

## Cobro del modelo 2.1 (igual que el Plan de Negocios) · 28 nov 2026
Reemplaza a «Cargo por servicio que paga el conductor». La app ahora cobra como dice el Plan de Negocios y el plan financiero.
- **El conductor no le paga a Parkium.** Solo paga el adelanto, que es del recinto, y el saldo al salir. Se quitó la fila «Servicio Parkium $110» al confirmar, y los textos de la reserva dicen que usar Parkium no tiene costo.
- **El recinto paga $100 por cada reserva pagada.** Se descuenta en la liquidación mensual: neto = cobrado − reembolsos − cargo Parkium. Si la reserva se reembolsa (cancelación en 5 minutos), no hay cargo.
- **La mantención mensual ($150.000) aparece en la liquidación** como dato informativo, porque se factura aparte. La instalación ($1.500.000) es un pago único fuera de la app.
- **Analíticas del panel:** «Ganancia del recinto» ya descuenta el cargo Parkium.
- **Base de datos:** migración `20261128000100_modelo_2_1.sql` (columnas `centros.cargo_reserva`, `centros.mantencion_mensual` y `reservas.cargo_recinto`). Las reservas antiguas conservan su `cargo_servicio`.

## Ajustes · 1 nov 2026
- **Cancelación sin costo: 5 minutos** (antes 2). Dentro de ese tiempo se devuelve todo lo pagado: adelanto y servicio. Migración `20261027001300_cancelar_5_minutos.sql`; también en la demo, la app y el panel.
- **Corrección:** sin internet la app ya no vuelve a decir «En vivo». Antes, si el socket tardaba en enterarse del corte, el vigilante de conexión la marcaba en vivo de nuevo. Por eso fallaba a veces la prueba «sin internet».

## Detector: solo autos estacionados y caja 3D · 1 nov 2026
- **Antes:** una plaza contaba como ocupada si el centro del rectángulo del auto caía dentro de ella, después de 2 s. Por la perspectiva, un auto que pasaba por el pasillo tapaba las plazas de atrás y las «ocupaba».
- **Ahora** (`detector/geometria.py`) un auto cuenta solo si cumple las tres reglas:
  1. **Contacto:** al menos la mitad de la franja de abajo del auto (donde tocan las ruedas) está dentro de la plaza.
  2. **Quieto:** se sigue cada auto entre cuadros y no cuenta si se movió en los últimos 3 s. Así no cuentan los que pasan, retroceden o maniobran.
  3. **Tiempo:** la plaza se ocupa tras 6 s con un auto quieto y se libera tras 5 s sin ninguno. Si el modelo pierde el auto en algunos cuadros, hay 1,5 s de tolerancia.
- **Caja 3D** alrededor de cada auto estacionado (`detector/dibujo.py`):
  - Tiene 8 vértices, con la base alineada a las líneas de la plaza y el techo arriba.
  - Las tres aristas de la esquina oculta van punteadas.
  - Los autos que no cuentan se marcan en gris: «en tránsito», «verificando» o «moviéndose».
- **Visto desde arriba**, el modelo general ubica bien los autos pero a veces los llama «celular» o «barco».
  - Con plazas dibujadas, ahora se acepta cualquier objeto con tamaño y forma de auto (`geometria.parece_auto`).
  - A futuro conviene entrenar el modelo con fotos de cámaras de estacionamiento.
- **Prueba con una foto real** (`detector/prueba_cajas.py`, resultado en `detector/pruebas/`):
  - 5 autos estacionados → plazas 54, 52, 51, 50 y 49 ocupadas; 46, 47, 48, 55 y 56 libres.
  - Un auto agregado cruzando el pasillo nunca ocupó una plaza.
  - Foto: «Cars are longer from above», Vlad Podvorny, CC BY 2.0.
- **Pruebas:** 11 de `test_geometria.py`, sin modelo (`python -m unittest test_geometria.py`). Además, una prueba del código real del detector sin ventana.
- **Instalación:** `requirements.txt`. El entorno `.venv` y los modelos `.pt` no se suben a git.

## Detector probado con video real · 2 nov 2026
- **Video:** cámara de seguridad real de un estacionamiento, de dominio público («BLK-HDPTZ12 Security Camera Parking Lot Surveillance Video», Wikimedia Commons).
  - Se usaron los primeros 2,5 minutos, mientras la cámara está fija. Después hace zoom.
  - Se marcaron 8 plazas a ambos lados de un pasillo con autos y personas pasando.
- **Resultado** (`detector/prueba_video.py`, imágenes en `detector/pruebas/`): todo acertado.
  - Las 7 plazas con auto quedaron ocupadas desde el segundo 9, y F3 libre.
  - **M4:** el auto se fue a los ~70 s y la plaza quedó libre a los 75 s.
  - **F3:** un auto llegó y se estacionó (ocupada a los 77,5 s); salió en reversa a los ~100 s (libre a los 105,5 s).
  - 3 autos que circularon por los pasillos nunca ocuparon una plaza, y las personas tampoco cuentan.
- **Velocidad:** ~2 cuadros por segundo en CPU (yolov8s). Alcanza para una cámara a 2 cuadros por segundo; para varias cámaras se necesita GPU o menos cuadros.
- **Correcciones que salieron de la prueba:**
  - **Visto desde atrás, un auto es casi cuadrado.** Si el modelo dice «auto», se le cree y solo se revisa el tamaño; la forma alargada se exige solo a lo que el modelo nombra distinto.
  - **Un auto por plaza:** si dos tocan la misma, gana el de más contacto.
  - **Fila de atrás:** el borde de abajo del auto debe llegar a la mitad de adelante de la plaza (`FONDO_MIN`). Sin esto, el auto de la fila de atrás dejaba M4 «ocupada» después de que su auto se fue.
  - **«En tránsito»:** solo se muestra en autos que se mueven, no en los estacionados fuera de las plazas marcadas.
- **Pruebas:** 14 en `test_geometria.py`.

## Mapeo de cámaras desde el panel (paso 1 de 4) · 2 nov 2026
- **Antes:** las plazas de cada cámara se dibujaban en el programa del detector y quedaban en un archivo de ese computador.
- **Ahora** se configuran en el panel y viven en la base (migración `20261027001400_mapeo_camaras.sql`). Así se adapta a las cámaras que tenga cada recinto, apunten donde apunten.
- **Foto de cada cámara:**
  - el detector la envía con el token de la cámara al partir y cada 10 min (`foto_desde_camara`);
  - o el admin la sube desde el panel si el detector todavía no está instalado.
- **Panel → Cámaras → 🗺️ Mapear:**
  - Sobre la foto, el admin elige una plaza del plano y toca sus 4 esquinas.
  - Pasa sola a la siguiente plaza, y las plazas vecinas pueden compartir esquinas.
  - Las esquinas se arrastran para ajustar. Clic derecho o Retroceso deshace un punto; Escape cancela.
  - Cada zona queda unida a la plaza real (p. ej. `utalca-central-A7`), en coordenadas de 0 a 1 que no dependen de la resolución de la cámara.
  - La lista «plazas que cubre» de la cámara se calcula sola a partir del mapeo.
- **El detector descarga su mapeo con el token:**
  - lo hace al encender y cada minuto (`config_camara`);
  - esas plazas reemplazan a las zonas locales e informa cada plaza por su id.
  - El admin corrige el mapeo y el detector lo toma solo, sin tocar su computador.
- **Seguridad:** solo el admin del recinto ve la foto y el mapeo. El detector solo ve los de su propia cámara, y solo con un token válido.
- **Prueba punta a punta con la base local** y el video de la cámara de seguridad:
  1. el detector subió la foto;
  2. en el panel se mapearon 8 plazas de UTalca (A1–A8) con clics reales;
  3. el detector las descargó y procesó el video;
  4. el panel mostró A4 libre (75 s) y A7 ocupada de 77,5 s a 105,5 s, como «cámara real».
- **Correcciones:**
  - En el panel, `hidden` no ocultaba elementos con `display:flex` (la franja de alertas aparecía vacía); ahora siempre oculta.
  - Un nombre ambiguo en `guardar_mapeo_camara`, encontrado por las pruebas.
- **Pruebas:** 20 de reglas, 49 de la base (incluye el mapeo: permisos, validaciones y descarga con token), 15 del detector y 8 de punta a punta.

## Mapeo de cámaras: proyección automática desde el plano (paso 2 de 4) · 2 nov 2026
- **Botón 📐 «Proyectar desde el plano»** en la ventana de mapeo. Muestra el plano del nivel debajo de la foto.
  - El admin toca 4 puntos en el plano y los mismos 4 en la foto, alternando. Lo mejor son las esquinas de una fila de plazas.
  - Con eso se calcula la perspectiva del suelo (homografía, `js/homografia.js`) y todas las plazas del nivel se dibujan solas sobre la foto.
  - Las plazas en diagonal se proyectan con su giro.
  - Se descartan las que quedan fuera de la imagen o detrás de la cámara.
- **Vista previa** en azul punteado con el código de cada plaza.
  - «Aplicar N plazas» las suma al mapeo. Si alguna ya estaba marcada, pregunta antes de reemplazarla.
  - Después se ajustan a mano, arrastrando sus esquinas, y se guarda como siempre.
- **Si 3 de los puntos están en línea recta** no hay proyección posible: avisa y pide marcarlos de nuevo.
- **Prueba en el navegador** (base local, cámara de UTalca, foto del video de seguridad):
  - Con solo las 4 esquinas del bloque A1–A4 se proyectaron 11 plazas, A1–A11 a lo largo de la fila.
  - Comparadas con las marcadas a mano, coinciden en un 91 % (A1 y A4) y un 82 % (A2 y A3). Las del medio no se marcaron, salieron solas.
- **Pruebas:** 4 nuevas en `tests/homografia.test.js`: los 4 puntos caen donde se marcaron, la perspectiva, los puntos alineados y el filtro de las que quedan fuera.

## Mapeo de cámaras: mapa de cobertura (paso 3 de 4) · 2 nov 2026
- **Panel → Cámaras → «Cobertura del estacionamiento».** Con el mapeo de todas las cámaras activas se colorea el plano de cada nivel (`js/cobertura.js`):
  - 🟩 **Vista por 2 o más cámaras.**
  - **Bien vista:** en la foto mide más de ~60×60 px.
  - 🟨 **Regular:** se ve chica.
  - 🟧 **Mal vista:** muy lejos. Con ese tamaño el detector la confunde o la pierde.
  - ⬛ **Sin cámara.**

  Al pasar el mouse sobre una plaza se ve qué cámaras la ven y qué tan bien.
- **Resumen por nivel:** el % de plazas bien cubiertas, en cada pestaña de nivel, y cuántas hay de cada tipo.
- **Dónde poner cámaras:**
  - Las plazas sin buena cobertura se agrupan **por pasillo**: dos filas que se miran a través de un pasillo forman una zona. Las filas espalda con espalda no se juntan, porque una cámara entre ellas solo vería parachoques.
  - Por cada zona se sugiere cuántas cámaras (una cada ~30 m de fila) y dónde: en el pasillo, mirando a ambas filas.
  - Se dibujan en el plano y se explican en palabras.
  - También avisa de las cámaras que todavía no tienen plazas mapeadas.
- **Prueba en el navegador** (UTalca, con las 8 plazas mapeadas de la cámara de seguridad):
  - 8 % bien cubierto: A1–A8 en verde y el resto gris.
  - Sugiere 3 cámaras en el pasillo de las filas A y B, y 3 en el de C y D.
- **Pruebas:** 3 nuevas en `tests/cobertura.test.js`: calificación por cantidad de cámaras y tamaño, agrupación por pasillo sin juntar filas espalda con espalda, ubicación en el pasillo, y que una plaza mal vista cuente como faltante.

## Mapeo de cámaras: conteo de entradas y salidas (paso 4 de 4) · 2 nov 2026
- **Cámaras de acceso** para niveles sin cámaras sobre las plazas. Una cámara en la entrada o la rampa cuenta los autos que cruzan una línea virtual: los que entran suman y los que salen restan.
  - No se sabe QUÉ plaza está libre, pero sí CUÁNTAS. Así todo recinto tiene disponibilidad desde el primer día, aunque sus cámaras no miren plazas.
  - Migración `20261027001500_conteo_accesos.sql`.
- **Panel → cámara → «Qué hace esta cámara»:** «Mira plazas» o «Cuenta autos en la entrada de un nivel».
  - En «🗺️ Mapear», la de acceso marca la línea (2 puntos) y el lado de adentro (1 toque). Queda una flecha «ENTRA».
  - En la lista avisa si falta marcar la línea.
- **El nivel medido por conteo:**
  - Su ocupación sale del conteo: «95 libres de 100».
  - El panel, la app y la pantalla de entrada lo usan solos, porque sale del mismo resumen.
  - En vez del plano (que mostraría todo «libre») se explica que se cuenta en el acceso.
  - **No acepta reservas de plaza puntual.** La base lo rechaza y la app solo ofrece los otros niveles.
  - Vuelve a medirse por plaza al quitar o desactivar su cámara de acceso.
- **Ajustar el conteo:** el admin corrige el número a mano (por ejemplo, al abrir, con el nivel vacío). Queda en el historial (`eventos_conteo`).
- **Límites del conteo:** nunca baja de 0 ni pasa de las plazas del nivel, para que los errores no se acumulen sin límite.
- **El detector** (`geometria.ContadorLinea`) mira dónde el auto toca el suelo.
  - Cuenta cuando pasa de un lado al otro, fuera de una franja angosta: un auto detenido sobre la línea no suma varias veces.
  - Solo cuenta los que cruzan dentro del largo de la línea; los que pasan por al lado no cuentan.
  - Une mejor los autos rápidos entre cuadros.
  - Baja la línea con el token y manda `reportar_conteo`.
- **Cobertura:** las plazas de un nivel por conteo salen en azul («por conteo en el acceso») y no piden cámaras.
- **Prueba con el video real:**
  - Con una cámara de acceso temporal de UTalca y una línea atravesando el pasillo, el detector real contó exactamente **1 entrada** en 2,5 minutos: el único auto que cruza ese punto, a los 23,8 s.
  - Ningún auto estacionado ni persona sumó.
  - La base quedó en «1 de 100», el panel mostró 99 libres y la app «95 libres» (después de ajustar a 5).
  - La cámara temporal se borró al final y UTalca volvió a medirse por plaza.
  - Imagen: `detector/pruebas/conteo-cruce.jpg`.
- **Pruebas:**
  - 28 de reglas.
  - 50 de la base (incluye cámara de acceso, reserva rechazada, línea, conteo con token, límites, ajuste manual, historial y vuelta a «por plaza»).
  - 22 del detector (7 de conteo).
  - 8 de punta a punta.

## Modo demo
Si no hay Supabase (o no responde), la app funciona en modo demo:
- Recintos del Maule: UTalca (piloto), Mall Plaza Maule, Portal Centro, Mall Curicó, Líder Curicó, Sodimac Curicó y Plaza Linares.
- Las cámaras están simuladas, y las cuentas y reservas se guardan en el navegador.
- En **Perfil → Modo demostración** se puede fijar la hora de la demo (por ejemplo, 18:30), para presentar a cualquier hora con los recintos abiertos.

En modo demo los pagos son simulados (pasarela de prueba). Con Supabase se usa Transbank a través de la función del servidor; las llaves nunca van en el navegador.

## Archivos
- `index.html`: la app original, mejorada (solo el HTML de las pantallas).
- `css/app.css`, `js/app.js`, `js/i18n.js`: estilos, código y textos de la app.
- `vendor/`: Leaflet y supabase-js guardados en la app.
- `../e2e/` + `../playwright.config.js`: pruebas de punta a punta (`npm run test:e2e`).
- `parkium-api.js`: la misma API (`ParkiumAPI`) sobre el motor que quede activo (Supabase o demo).
- `js/store-supabase.js`: el motor Supabase (misma interfaz que el demo).
- `tests/`: pruebas automáticas de las reglas de reserva.
- `js/seed.js`: los recintos y el plano de cada nivel.
- `js/store.js`: datos de la demo, simulador de cámaras y sincronización entre pestañas.
- `js/pagos.js`: Webpay Plus y Oneclick (simulados o vía backend).
- `manifest.webmanifest`, `sw.js`, `icons/`: la app instalable.
- `panel.html`: el panel del administrador del recinto (incluye el editor del plano).
- `pantalla.html`: la pantalla de la entrada del estacionamiento.
- `js/plano-oscuro.js`: el dibujo del mapa de espacios, compartido por la app y el panel.
- `js/guia.js`: la guía dentro del estacionamiento (camino y pasos hasta la plaza).
- `js/homografia.js`: proyección del plano sobre la foto de una cámara (mapeo automático de plazas).
- `js/cobertura.js`: qué plazas ven las cámaras y dónde conviene poner más.
- `detector/parkium.py` + `detector/puente.py`: el detector YOLO conectado a la app.

## Para probarla
1. Desde la carpeta `Parkium FEP`, corre:
   ```bash
   python -m http.server 5173 --directory app
   ```
2. Abre `http://localhost:5173`.
   - Con Supabase local encendido (`npx supabase start`), usa la base de pruebas.
   - Si no está encendido, usa el modo demo.

## Detector listo para demostrar · 29 nov 2026
- `detector/parkium.py` ahora analiza en un hilo aparte: la ventana sigue fluida (~8 cuadros/s) mientras la IA analiza ~2 cuadros por segundo.
- Usa la misma configuración que se validó en el video real: `yolov8s.pt` a 1280 px (antes `yolov8n` a 640). Para computadores lentos: `--modelo yolov8n.pt --imgsz 640`.
- Nuevas opciones `--modelo`, `--imgsz` y `--zonas`; con `--video`, `--rtsp` o `--cam` el video parte solo cuando el modelo está listo.
- `detector/Probar detector (video demo).bat`: doble clic y abre el detector sobre el video de prueba (Wikimedia Commons, dominio público) con las 8 plazas ya marcadas.
- Prueba repetida el 29 nov: los 10 cambios de plaza del video (0–150 s) correctos, igual que el 2 nov. Resultados en `detector/pruebas/video/salida/`.

## Detector manejado desde el panel · 29 nov 2026
- `detector/servicio.py` + `detector/Iniciar detector.bat`: el detector corre sin ventana y se maneja desde **panel → Cámaras**.
- En cada cámara: **Editar** → «Link del video» (RTSP, YouTube en vivo, archivo o n.º de webcam; se guarda en ese navegador), **▶ En vivo** (el detector abre esa cámara y el panel muestra el video con lo que ve la IA, análisis por segundo, vehículos y plazas ocupadas) y **🗺️ Mapear → 📸 Foto del detector**. Al guardar el mapeo, el detector lo usa al instante.
- El puente suma `GET /video` (MJPEG), `GET /foto`, `GET/POST /config`; los estados llegan a la app y al panel como «cámara real».
- Cámaras públicas de YouTube con `yt-dlp` (en requirements.txt; usa Node.js para leer YouTube).
- El tamaño de análisis nunca supera el del cuadro (una cámara chica analiza más rápido).
- Probado en vivo con la cámara pública del estacionamiento del Aeon Mall Suzaka (Japón, YouTube RzbrBOXhNsw): 6 plazas mapeadas desde el panel, las 4 con auto ocupadas y las 2 vacías libres. Ver `detector/pruebas/camara-mall-en-vivo-deteccion.jpg`. Pruebas manuales: `node e2e/detector-panel.js` y `node e2e/detector-mapear.js`.

## Tu computador como servidor · 29 nov 2026 (madrugada)
- **`Iniciar servidor Parkium.bat`** (carpeta Parkium FEP): enciende Docker y la base (Supabase local, aplica migraciones), respalda la base (`servidor/respaldos/`, últimas 7), abre dos túneles de Cloudflare (base + detector), levanta la función de pagos y el detector, y escribe `servidor.json` en el repositorio de la página. La página de siempre lo lee: con el servidor encendido usa datos reales y compartidos; apagado, vuelve sola a la demo. Si un túnel o proceso se cae, lo vuelve a levantar y avisa la dirección nueva (escrito, no probado a fondo).
- **Seguridad:** la base local tenía las claves de desarrollo públicas de Supabase. Ahora usa un secreto propio (`supabase/config.toml`, `auth.jwt_secret`): la llave de administrador no sale de este computador. Se actualizó la llave anon de pruebas en `config.js`.
- **Detector con varias cámaras a la vez** (`servicio.py`): cada cámara lee su video; una IA las analiza por turnos. Rutas con `?cam=`. Con base, cada cámara informa con su token (el panel lo genera al tocar «▶ En vivo»).
- Panel: lista con varias cámaras en vivo; el detector del servidor se conecta solo.
- Migración del modelo 2.1 **aplicada y probada**: 50 pruebas de la base OK (incluye liquidación con cargo Parkium).
- **Precisión:** `detector/medir_precision.py` (registrar / resultado). Registro en curso con la cámara del Aeon Mall (`detector/pruebas/precision-aeon/`, una foto cada 10 min por 14 h, de día y de noche). Primeras 2 fotos: 11 de 12 plazas bien.
- `servidor/Activar inicio automatico.bat` y `Desactivar…`: encender el servidor al iniciar Windows (no activado).
- Cuenta fija de conductor también en la base real (la crea el servidor).

## Precisión medida y detector afinado · 29 nov 2026 (versión final 3.0)
- **Precisión real** en la cámara del Aeon Mall (16 fotos, 96 plazas revisadas a mano, de día y de noche): **95 de 96 bien (99 %)**, ninguna plaza marcada ocupada sin auto. Con las reglas nuevas, las mismas 16 fotos dan **96 de 96**.
- **Error corregido:** un auto bien estacionado con la trompa sobre la solera (fuera del dibujo de la plaza) no contaba. Ahora la parte que sobresale por delante de la plaza no resta (`geometria.contacto`).
- **Noche y lluvia:** si el cuadro está oscuro, el detector lo aclara antes de la IA (`parkium.aclarar`). Con las fotos de día oscurecidas y con lluvia simulada: 59 → 62 de 72 plazas bien, sin inventar autos. Se probó también quitar el ruido y bajar la confianza: no ayudaban.
- `medir_precision.py resultado --hora-local 9` separa día y noche por la hora de la cámara (el estacionamiento iluminado de noche engañaba al criterio por brillo) y `medir_precision.py estres` vuelve a pasar la IA por las fotos anotadas, tal cual, oscurecidas y con lluvia.
- `node e2e/servidor-publicado.js` sin argumentos usa el servidor encendido (antes, sin argumentos, probaba la demo sin avisar).

## Lo que promete el plan, cumplido · 29 nov 2026 (versión 3.1)
- **Sin imágenes guardadas:** migración `20261129000100_sin_fotos_de_camaras.sql` borra la tabla `camaras_fotos` y las funciones que la llenaban (`guardar_foto_camara`, `foto_desde_camara`). El detector con ventana ya no manda una foto cada 10 minutos. En el panel, «🗺️ Mapear» toma la foto del detector (sola, si la cámara está «▶ En vivo») o una subida a mano, y la usa solo mientras la ventana está abierta. Lo único que se guarda son los polígonos de las plazas. La política de privacidad lo dice.
- **Rotación:** migración `20261129000200_rotacion.sql`: `analitica_centro` suma `llegadas_camara` y `rotacion` (llegadas vistas por las cámaras ÷ plazas ÷ días). En la demo se calcula con la ley de Little (horas abiertas × ocupación ÷ estadía). Panel → Analíticas: tarjeta «Rotación» (reemplaza «Ingreso por reserva», que repetía el ticket promedio).
- **YouTube sin audio:** muchas cámaras en vivo ahora vienen solo con video; `servicio.resolver_fuente` acepta ese formato.
- Pruebas nuevas: `e2e/panel.spec.js` (rotación visible; la foto del mapeo no queda guardada) y la de la base comprueba que ya no existe dónde guardar fotos.

## Precisión en una segunda cámara · 29 nov 2026 (versión 3.1.1)
- **Brighton (Utah):** 41 fotos con nieve y dos filas de plazas, de las 13:50 a las 20:30 de allá, revisadas a mano. Registro en vivo: **93,5 %**. Foto por foto con las reglas de v3.1: **97,7 %**. Ninguna plaza ocupada inventada en ningún caso.
- **Noche:** el lote se vació antes de oscurecer, así que con poca luz solo se pudo comprobar que no inventa autos (50 de 50). Con autos, la noche sigue medida con fotos oscurecidas: 94,9 % a la mitad de luz.
- **Dónde falla:** la fila de atrás cuando los autos de adelante la tapan, y una camioneta grande cruzada entre la plaza y el pasillo. La IA la ve, pero el filtro de tamaño la descarta a propósito. Se probó medir solo la parte de la camioneta que queda dentro de la plaza, pero no cambió nada y se dejó como estaba.
- `medir_precision.py`:
  - `verdad.json` acepta `{"ocupadas": [...], "dudosas": [...]}`; las dudosas no se cuentan.
  - `resultado --plazas-solo A1,A2` mide solo algunas plazas.
