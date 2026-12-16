# Mapa Touge Spirit

Editor de trazados fijos integrado en **Rutas oficiales**. El mapa se abre a pantalla completa con ortofotografía PNOA y etiquetas IGNBaseOrto por defecto, recorrido rosa neón, controles y panel de actividad plegable. El botón Mapa/Aéreo alterna entre OpenStreetMap y la vista híbrida; si no carga la ortofotografía inicial, se recurre al mapa de carreteras. El organizador crea la actividad de tipo ruta desde el panel habitual, abre el mapa, elige esa actividad y pulsa **Editar trazado**. Puede marcar, arrastrar o quitar puntos de paso, calcular un trazado por carretera o importar un track GPX. Revisar visualmente y publicar guarda la geometría, no una colección de destinos; no hay recálculo durante la conducción. Los inscritos y organizadores consultan el mismo recorrido, pueden exportarlo como GPX y activar el seguimiento local de su propio GPS sin compartirlo con el club.

## Activación

1. Revisar esta rama y la vista previa de Vercel.
2. En SQL Editor del proyecto Touge Spirit, aplicar `supabase/route-map.sql` (es independiente e idempotente). No ejecutar en otras bases. No contiene cambios de datos existentes.
3. Probar desde dos cuentas de prueba de una actividad de hoy: organizador, líder asignado, miembro inscrito y, por separado, miembro no inscrito. El organizador publica una geometría, el líder acepta el permiso GPS y el inscrito verifica que aparece su convoy. Al desactivar, debe desaparecer. La cuenta no inscrita no debe recibir posiciones; un pasajero no debe poder enviar GPS.
4. Fusionar la rama cuando estén verificadas la compilación, la funcionalidad y la política de privacidad del club.

## Privacidad y funcionamiento

- Envío voluntario, solo líder designado de una actividad del día, con posición nueva cada ~1 segundo mientras el navegador y la red lo permitan; sin historial. La precisión máxima aceptada es 250 m; los marcadores caducan a los 45 segundos, y la posición se elimina al pulsar detener. Una tarea pg_cron, **si ya está disponible**, purga las posiciones caducadas cada minuto; sin pg_cron se purgan al enviar nuevas posiciones y la consulta nunca devuelve posiciones vencidas. No se debe mostrar el mapa a terceros ni compartir ubicación desde casa.
- Datos accesibles solo mediante funciones con autorización del servidor. Las tablas de trazados y posiciones están en esquema privado, RLS activado, sin permisos directos a clientes. Las coordenadas GPS exactas no se envían directamente al proveedor de rutas ni de mapas; el proveedor de teselas recibe las peticiones del área visible del mapa.
- El navegador puede suspender el GPS en segundo plano, con móvil bloqueado, modo ahorro o pérdida de red. No es un sistema de emergencia ni una aplicación de guiado giro a giro; no garantiza disponibilidad continua. La consulta del mapa y la edición deben hacerse con el vehículo estacionado o por un copiloto.
- Leaflet 1.9.4 se carga al abrir el mapa con integridad SRI. Teselas TMS PNOA MA/IGNBaseOrto del IGN con atribución visible CC BY 4.0 ign.es (https://www.ign.es/web/politica-datos), teselas OpenStreetMap como alternativa con atribución y sin descarga masiva, OSRM FOSSGIS para cálculos deliberados de baja frecuencia. El proveedor puede cambiar o no estar disponible. Los puntos introducidos para calcular rutas se envían a OSRM y pueden figurar en sus registros (no se envía información de GPS en directo). Si crece el uso, contratar/autoalojar una solución de mapas y rutas. Comprobar que `exclude=motorway` continúa soportado y verificar la carretera antes de publicar; si falla, el editor permite importar GPX o dibujar manualmente.
- Los trazados manuales unen puntos y no garantizan que sigan carreteras, incluso si se revisaron. No usar como indicaciones de seguridad. GPX y trazados calculados tampoco garantizan que no haya obras o cortes.

## Pruebas

`node scripts/test-route-map.mjs` desde la raíz (requiere `npm install`). Usa PGlite local, roles ficticios y datos de prueba, sin conectarse a producción. Comprueba los permisos, la validación del trazado, el guardado, el GPS exclusivo del líder, el acceso según inscripción y día de actividad, la caducidad, la revocación del envío y la aceptación del segundo punto GPS aproximadamente un segundo después.
