# 峠 Touge Spirit · Web

Web de la comunidad **Touge Spirit · Almería Motor Club**, hecha con **Angular 22**.
Se compila a una web estática **prerenderizada**: el HTML ya sale con todo el
contenido (portada, evento, fichas del garaje…) y Angular lo hace interactivo en
el navegador. Se puede alojar gratis en Netlify, Cloudflare Pages o GitHub Pages.

```
web/                         ← la app Angular
  src/index.html             ← <head>: título, metadatos, fuentes
  src/styles.css             ← todos los estilos
  src/app/
    app.ts                   ← página: une todas las secciones
    config.ts                ← enlaces editables (WhatsApp, Instagram…)
    models.ts                ← tipos de datos del garaje y utilidades
    components/              ← una carpeta por sección: nav, hero, event, about,
                               garage, routes-section, rules, community, footer,
                               car-modal (ficha), lightbox (visor), icon (iconos SVG)
    services/                ← garage (datos y filtros), scroll (saltos a secciones), ui
    directives/              ← reveal (aparición al hacer scroll), tilt (cartel 3D)
  public/                    ← se copia tal cual a la web publicada
    data/garage.json         ← generado por la sincronización
    img/                     ← fotos optimizadas, con las matrículas tapadas
scripts/
  sync-garage.mjs            ← lee la exportación de WhatsApp y genera el garaje
  plates-sheet.mjs           ← hojas para revisar y marcar matrículas
  build-assets.mjs           ← optimiza logo y fotos de ./Docs
  serve.mjs                  ← sirve la web compilada (como un hosting)
data/
  garage.overrides.json      ← correcciones manuales del garaje
  plates.json                ← zonas de matrícula que se difuminan
Docs/                        ← material original (no se publica)
backup/                      ← versiones anteriores de la web
```

## Requisitos

- **Node.js 22.22.3 o superior** (Angular 22 lo exige). El proyecto incluye
  `.node-version` (Node 24.23.0): con fnm, `fnm use` lo selecciona solo.

## Puesta en marcha

```powershell
npm install
npm --prefix web install
npm run dev        # desarrollo con recarga automática → http://localhost:4200
```

Para publicar:

```powershell
npm run build      # genera web/dist/touge-spirit/browser  ← esto es lo que se sube
npm run preview    # prueba esa carpeta en http://localhost:4300
```

## Publicar (Vercel)

La web está en **https://touge-spirit.vercel.app** (proyecto `touge-spirit` en Vercel)
y el código en GitHub (repo privado `RobNotBot/touge-spirit`).

**Se publica sola:** Vercel está conectado al repo. Cada commit que llega a la rama
`main` de GitHub (`git push`) se compila y se pone en producción en uno o dos
minutos. Si la compilación falla, la web sigue con la versión anterior y Vercel
avisa por email. Los commits a otras ramas crean una vista previa (URL aparte, solo
visible con tu cuenta de Vercel), sin tocar la web pública.

Ajustes del proyecto en Vercel: carpeta raíz `web`, Node 24, y `web/vercel.json`
(`npm run build`, salida `dist/touge-spirit/browser`, caché).

Vercel compila lo que hay **en GitHub**: si actualizas el garaje (`npm run sync`),
haz commit y push de los cambios. Para desplegar a mano sin pasar por GitHub
(desde la raíz del repo, que está vinculada en `.vercel/`):

```powershell
npm run deploy
```

También vale cualquier hosting estático (Netlify, Cloudflare Pages…): directorio
base `web`, comando `npm run build`, carpeta de publicación `dist/touge-spirit/browser`.

## Actualizar THE GARAGE desde WhatsApp

WhatsApp no ofrece una API para leer grupos o comunidades, así que el garaje se
sincroniza a partir de la exportación del chat:

1. En WhatsApp abre **EL GARAJE** → ⋮ → *Más* → **Exportar chat** → **Incluir archivos**.
2. Guarda el `.zip` en `Docs/` (o en cualquier carpeta).
3. Ejecuta:

   ```powershell
   npm run sync                                   # usa el zip más reciente de Docs/
   npm run sync -- "C:\ruta\al\chat.zip"          # o uno concreto
   ```

4. Vuelve a compilar (`npm run build`) y publica: los datos del garaje se
   incluyen en la web al compilar.

El script:

- Lee las fichas de la plantilla (tolera variaciones: `↳`, `L,`, sin etiquetas, enlaces en otra línea…).
- Agrupa los mensajes repetidos del mismo miembro sobre el mismo coche (gana el dato más reciente).
- Detecta fotos duplicadas y se queda con la de más resolución.
- Excluye a quien haya sido eliminado del grupo o se haya salido.
- Difumina las matrículas marcadas en `data/plates.json`. **Una foto sin revisar no se publica.**
- Genera WebP (y AVIF) de 360, 640 y 1400 px y borra las fotos que ya no se usan.
- **Nunca** escribe números de teléfono en la web.

### Matrículas (obligatorio para fotos nuevas)

Cuando la sincronización avise de fotos «sin revisar matrículas»:

1. `npm run plates` → crea en `plates-review/` hojas con esas fotos cuadriculadas al 10 %.
2. En `data/plates.json` añade una línea por foto con la zona de cada matrícula,
   `[x, y, ancho, alto]` de 0 a 1 leído en la cuadrícula (deja margen). Si no se ve
   ninguna matrícula, pon `[]`.
3. `npm run plates -- --zoom NOMBRE_FOTO` → recorte ampliado ya difuminado, para
   comprobar que no se lee nada. Luego `npm run sync`.

### Correcciones manuales

Edita `data/garage.overrides.json` y vuelve a ejecutar `npm run sync`:

```json
{
  "hide": ["id-del-coche-a-ocultar"],
  "cars": {
    "toyota-gr86-gabi": { "model": "GR Yaris" },
    "honda-s20000-david": { "model": "S2000" }
  }
}
```

Los `id` de cada coche están en `web/public/data/garage.json` y en la URL de su
ficha (`/#coche/<id>`).

### Añadir un coche que no está en el canal

Si alguien manda su ficha por privado: guarda la foto en `Docs/garage-manual/`,
marca su matrícula en `data/plates.json` (con el nombre del archivo) y añade la
ficha en `"add"` de `data/garage.overrides.json` con los campos de la plantilla
(`owner`, `brand`, `model`, `year`, `engine`, `power`, `mods`, `instagram`,
`tiktok`), la fecha `joined` y la lista `photos`. Luego `npm run sync`.

### Origen (JDM, Europa, USA, Corea)

La etiqueta de origen va según **dónde se fabrica el modelo**, no según la
marca: un Toyota Yaris hecho en Francia es «Europa» y un i20 N hecho en Turquía
también. La tabla está en `scripts/sync-garage.mjs` (`MODEL_COUNTRY` y
`BRAND_COUNTRY`) y la ficha de cada coche muestra «Fabricado en». Para corregir
un coche concreto: `"madeIn": "País"` en sus overrides. En los filtros solo
aparecen los orígenes que tienen algún vehículo.

### Curiosidades y fábrica

Salen en la ficha de cada coche y se editan en `data/modelos.json`: cada regla
indica la marca, un patrón del modelo (y opcionalmente años), la fábrica y una
lista de curiosidades. Un coche recibe las de todas las reglas que encajan. Si
entra un modelo nuevo sin regla, su ficha sale sin curiosidades hasta que se
añada. Para un coche concreto: `"factory"` o `"facts"` en sus overrides.

La ficha de cada coche tiene tres pestañas: **Ficha** (lo que puso el dueño y
las curiosidades), **Técnica** (motor, potencia y año del coche; generación,
carrocería y tracción del modelo, con `"tecnica"` en `data/modelos.json`; y la
**ficha técnica completa** de una versión de referencia, al estilo km77) y **Mecánica** (búsquedas de vídeos tutoriales en YouTube y
de manuales con el nombre `"busqueda"` del modelo; los enlaces elegidos a mano
van en `"recursos"` y salen arriba como «Recomendado por la comunidad»).

### Fichas técnicas completas

Están en `data/fichas.json`: cada ficha tiene la versión de referencia, la URL
de donde salen los datos (km77, Wikipedia o la marca), una nota opcional, la
lista de coches (`"coches"`, por id) a los que se aplica y las secciones Motor,
Transmisión, Prestaciones y consumo, Dimensiones y peso y Chasis. Un coche sin
ficha muestra «Todavía no tenemos la ficha completa» y un enlace para buscarla
en km77. Al añadir una, copia los datos de la fuente: no pongas datos sin fuente.

### Roles

`"role"` en los overrides de un coche (o en una ficha de `"add"`) pone una
etiqueta en su tarjeta y su ficha: `"Fundador"`, `"Desarrollador web"`…

## Pase de temporada (Supabase)

Cuentas, check-in con QR, niveles y ranking. Los datos viven en
[Supabase](https://supabase.com) (gratis para este tamaño). Mientras
`supabase.url` esté vacío en `web/src/app/config.ts`, la sección muestra los
niveles y «El pase abre pronto». Niveles y recompensas: `web/src/app/pass.config.ts`.

### Ponerlo en marcha (una vez)

1. Crea una cuenta en supabase.com y un proyecto nuevo, en una región de la UE
   (por ejemplo Frankfurt o París).
2. **SQL Editor** → pega todo `supabase/schema.sql` → **Run**. Crea las
   tablas, las reglas de seguridad y la «Temporada 1». Se puede volver a
   ejecutar sin perder datos.
3. **Authentication → URL Configuration**: *Site URL*
   `https://touge-spirit.vercel.app`, y en *Redirect URLs* añade
   `https://touge-spirit.vercel.app/**` y `http://localhost:4200/**`.
4. **Emails**: el servicio de correo que trae Supabase solo envía a los
   miembros del equipo del proyecto. Para que los miembros reciban el email de
   confirmación y el de «he olvidado la contraseña», configura un SMTP propio
   en **Authentication → Emails → SMTP Settings** (por ejemplo Brevo, gratis
   hasta 300 emails/día). Si de momento no quieres, desactiva *Confirm email*
   en **Authentication → Sign In / Providers → Email** (las cuentas funcionan,
   pero sin recuperar contraseña por email).
5. **Project Settings → API Keys**: copia la *Project URL* y la clave pública
   (*publishable* o *anon*) en `supabase` de `web/src/app/config.ts`. Es
   pública por diseño: lo que protege los datos son las reglas del esquema.
   **Nunca** pongas la *secret* / *service_role* en la web.
6. `npm run deploy`.

### Temporadas, experiencia y recompensas

- **Temporada 1:** del 1 de diciembre de 2026 al 30 de junio de 2027. **25 niveles**: del
  1 al 20 es el pase y del 21 al 25 el **sobrepase** (solo títulos de temporada).
- **Experiencia (XP):** cada nivel pide 100 XP (se puede cambiar por nivel). Cada
  actividad validada con QR da la XP que el admin le ponga al crearla: 100 = un nivel,
  50 = medio nivel, 0 = no suma. Un admin también puede sumar o quitar XP a mano
  (panel → Miembros → ± XP), con un motivo que ve el miembro.
- **Recompensas:** fila gratis en todos los niveles y fila premium en los niveles 5, 10,
  15 y 20. Estados: 🔒 bloqueada · 🔓 para reclamar · 📦 pendiente de entrega · ✅
  reclamada. Al alcanzar un nivel, el miembro pulsa **Reclamar**: lo digital (títulos,
  insignias, marcos) va directo a su perfil; lo físico (objetos, ventajas) queda
  pendiente hasta que un admin lo marca como entregado. Algunas piden adjuntar una foto
  (p. ej. el sticker personalizado de su coche); la matrícula se tapa antes de subirla.
- **Misiones:** Constancia (4 rutas oficiales seguidas), Veterano (10 actividades),
  Solidario (una actividad benéfica), Tu coche en sticker (3 asistencias, con foto) e
  Incondicional (nivel 20) se cuentan solas. **Líder y Explorador** son «especiales»:
  la web no puede saber quién ha liderado un convoy o propuesto una ruta, así que las
  marca un organizador o admin (panel → Miembros → +1). Al completarlas, se reclaman
  igual que las recompensas.
- **Fin de temporada:** a partir de la fecha de fin ya no se suma XP; se puede seguir
  reclamando lo alcanzado y lo digital se conserva para siempre.
- **Perfil** (Mi perfil): foto (por defecto la de su coche publicado), título y marco
  elegidos entre los conseguidos, insignias, racha, historial con XP, misiones y
  regalos físicos pendientes o entregados.

### Inscripciones y convoyes

- En **Actividades de la temporada** cada miembro con cuenta pulsa **Apuntarme**, elige
  con qué coche viene (de Mi garaje o escrito a mano) y puede dejar una nota para el
  organizador. Se puede desapuntar hasta el día de la actividad.
- Los miembros con cuenta ven quién va (apodo y coche); sin cuenta solo se ve cuántos
  van. Las notas solo las ven los organizadores.
- Los **organizadores** reparten a la gente en convoyes (1, 2, 3…), marcan quién lidera
  cada uno (uno por convoy) o lo reparten solo de 5 en 5, y pueden **copiar los convoyes**
  para pegarlos en el grupo de WhatsApp. Al miembro le llega un aviso con su convoy.
- **Plazas de salida:** en el panel de admin → Actividades → «Puntos de encuentro» se
  pegan las plazas del aparcamiento tal y como salen de Google Maps:

  ```
  Convoy 1
  Líder - Plaza 101: 36.8395607, -2.4332350
  Plaza 99: 36.8395414, -2.4332336
  ```

  Cada actividad elige su punto de encuentro (ya viene cargado el «Parking de salida»,
  7 convoyes y 35 plazas). Entonces, al apuntarse, cada miembro elige su plaza en un
  mapa dibujado con esas coordenadas (el norte arriba), y la plaza decide su convoy. Las
  plazas de líder (★) solo las asigna un organizador, que también puede mover a la gente
  o «dar plaza a quien no tiene». Desde su plaza hay un enlace «Cómo llegar» a Google Maps.

### Cómo se validan las asistencias (QR)

1. Cada miembro abre **Mi QR de asistencia** en su pase. Es personal y cambia
   cada 30 segundos (lo firma la base de datos con un secreto que la web no
   puede leer), así que una captura reenviada por WhatsApp no sirve.
2. Un **organizador** pulsa **Validar asistencia**, elige la actividad y
   escanea con la cámara. Ve el apodo y el coche de cada uno para comprobar que
   es quien tiene delante. Si a alguien no le va el móvil, lo marca por su apodo.
3. Suma la XP de la actividad al momento (al miembro le sale «¡Validado!»). Si se valida a
   alguien por error, el organizador lo quita de la lista. Queda guardado qué
   organizador validó cada asistencia.

### Panel de admin (en la web)

Los admins tienen el botón **Panel de admin** en su pase:

- **Actividades:** crear, editar o borrar actividades (fecha, horas del check-in y
  cuánta XP dan).
- **Miembros:** progreso de cada uno, sumar o quitar XP, hacer o quitar organizadores,
  activar el premium (cuando ha pagado), registrar aportaciones y sumar progreso en las
  misiones especiales.
- **Entregas:** regalos físicos reclamados (con la foto adjunta si la hay); se marcan al
  entregarlos. Historial con quién y cuándo los entregó.
- **Finanzas:** registrar gastos e ingresos de la tesorería y ver o borrar
  aportaciones y pases premium.
- **Temporada:** fechas y nombre, XP de cada nivel, recompensas (nombre, tipo, imagen,
  si piden foto), misiones, y crear y activar la siguiente temporada (copia los niveles).
- **Talleres:** verificar solicitudes de propiedad de negocios y añadir negocios nuevos.
- **Coches:** la revisión de Mi garaje.

Hacer admin a alguien solo se puede desde Supabase (SQL más abajo).

### Apoya el proyecto y tesorería

- **Pase premium:** 35 € por temporada (provisional).
- **Rangos de colaborador** por aportaciones acumuladas: SUPPORTER 15 €, BOOSTER 25 €,
  BEATER 40 €. Su distintivo sale en el ranking y en sus reseñas.
- **Pagos:** de momento se pagan a un admin (Bizum o en mano) y él lo registra en el
  panel; el miembro recibe un aviso.
- **Tesorería:** saldo, ingresos, gastos y en qué se usa el dinero, visible solo para
  miembros con cuenta. Las aportaciones aparecen sin nombre.

### Avisos

Campana en el menú (solo con sesión): coche aprobado o rechazado, misión completada,
premium activado, aportación registrada, respuesta a tu reseña, reseña nueva en tu
negocio, solicitudes de propiedad (a los admins)…

### Del día a día (admins, desde el panel de Supabase)

**Crear una ruta** (mejor desde el panel de admin; también por SQL):

```sql
insert into routes (season_id, title, kind, date, points, checkin_opens, checkin_closes)
select id, 'Ruta Alboloduy', 'ruta', '2027-01-17', 100,
       '2027-01-17 08:00+01', '2027-01-17 23:59+01'
from seasons where is_active;
```

`kind` puede ser `ruta`, `quedada` o `evento`, y `points` lo que valga.

**Nombrar organizadores** (pueden validar asistencias, nada más; los admins ya lo son):

```sql
update profiles set is_organizer = true  where lower(alias) = lower('Apodo');
update profiles set is_organizer = false where lower(alias) = lower('Apodo');  -- quitarlo
```

**Ver quién validó qué** en una ruta:

```sql
select p.alias, c.created_at, v.alias as validado_por
from checkins c join profiles p on p.id = c.user_id
left join profiles v on v.id = c.validated_by
join routes r on r.id = c.route_id
where r.title = 'Ruta Alboloduy' order by c.created_at;
```

**Nueva temporada:** mejor desde el panel de admin → Temporada (copia los niveles).
La XP vuelve a cero; la de la anterior y lo digital conseguido se guardan.

**Borrar una cuenta**: Authentication → Users → el usuario → *Delete user*
(se borran también su perfil y sus check-ins).

### Probarlo

- `npm run test:pase` prueba el esquema en una base de datos local (PGlite):
  que nadie pueda sumarse XP ni reclamar lo que no ha alcanzado, fabricar o reutilizar un QR (firma,
  caducidad), que solo los organizadores validen, el ranking y las temporadas.
- En desarrollo (`npm run dev`), abre `http://localhost:4200/?pase-demo#pase`:
  la web usa **la misma base de datos** (`supabase/schema.sql`) ejecutándose en tu
  navegador con PGlite, con miembros de prueba («Piloto demo 1/2/3», email
  `demo1@example.test`… y contraseña `demo-pass`). La primera cuenta que crees es
  admin y organizadora. Al recargar se borra todo. En la web publicada ese modo no
  existe (ni se incluye).

## Talleres afiliados y reseñas

La sección `#talleres` muestra las fichas de los negocios (tabla `workshops`:
contacto, cita, horario, servicios, oferta para miembros y fotos) y las reseñas de
los miembros. `web/src/app/talleres.config.ts` solo guarda unos datos de serie que
se ven mientras la web conecta.

- **Propietarios:** en cada ficha, «¿Eres el propietario de este negocio?». Un admin
  lo comprueba (por teléfono o en persona) y lo verifica en el panel → Talleres.
  Desde entonces la ficha lleva «Propietario verificado» y el dueño puede editarla
  (contacto, horario, servicios, oferta, hasta 8 fotos con las matrículas tapadas) y
  responder públicamente a las reseñas, pero no editarlas ni borrarlas. Le llega un
  aviso con cada reseña nueva y al autor cuando le responden.
- **Reseñas:** una por miembro y taller (coche, servicio, nota, mes de la visita,
  texto, hasta 4 fotos y 1 vídeo), editables o borrables por su autor. Llevan su foto
  de perfil y su distintivo de colaborador. Los demás pueden marcarlas como «útiles».
- **Ocultar una reseña:** los admins tienen un botón «Ocultar» en cada reseña (y
  «Mostrar» para deshacerlo). Su autor la sigue viendo, marcada como oculta.
- **Añadir un negocio:** panel → Talleres → Añadir. Su propietario ya puede reclamarlo.
- **Fotos y vídeo**: cada reseña admite hasta 4 fotos (pasan por la misma
  herramienta que tapa matrículas) y 1 vídeo de hasta 90 s y 40 MB (MP4, WebM o
  MOV), en el bucket público `reviews`. Los vídeos no se pueden tapar: el autor
  confirma que no se leen matrículas. El plan gratuito de Supabase da 1 GB de
  almacenamiento: vigila el uso en Storage si se suben muchos vídeos.
- `npm run test:pase` también prueba las reseñas (nadie escribe reseñas a mano
  ni borra las de otro, validaciones, ocultar). En desarrollo,
  `/?pase-demo#talleres` trae dos reseñas de prueba.
- Si los esquemas ya estaban en Supabase, vuelve a pegar `supabase/schema.sql`
  entero en el SQL Editor: añade lo nuevo sin borrar nada.

## Mi garaje (coches de cada cuenta)

Con la cuenta del club, cada miembro puede subir hasta 5 vehículos desde la web
(botón **Mi garaje** en El Garaje o en su pase) o **reclamar** uno que ya
estaba en El Garaje («¿Es tu coche? Reclámalo» en su ficha).

- **Catálogo**: al añadir el coche se busca la versión (`web/public/data/catalogo.json`)
  y se rellenan solos marca, modelo, motor, potencia y la ficha técnica completa,
  además del país de fabricación y las curiosidades. Sale de `data/fichas.json`:
  para que crezca, añade fichas **con fuente** y ejecuta `npm run catalog`
  (`npm run sync` ya lo hace). Si una versión no está, el dueño lo rellena a mano.
- **Matrículas**: al subir cada foto, el dueño dibuja un recuadro sobre la
  matrícula y se difumina en su propio móvil; solo se suben las versiones
  tapadas (1400 y 640 px). Tiene que confirmar que no se ve ninguna.
- **Revisión**: nada sale en El Garaje hasta que un admin lo aprueba (Mi garaje
  → pestaña **Revisión**, solo la ven los `is_admin`). Si el dueño edita un
  coche aprobado, sigue saliendo la versión anterior hasta que se apruebe la
  nueva. Al rechazar hay que poner el motivo, que el dueño ve.
- **Reclamar**: el admin debe confirmar por el grupo que quien reclama es el
  dueño. Al aprobarlo, la ficha del canal se sustituye por la de la cuenta (con
  el mismo enlace `#coche/…`, el mismo rol y la misma fecha de entrada).
- **Anunciarlo en WhatsApp**: al aprobar un coche aparece el anuncio ya escrito
  (coche, dueño, datos, mods y enlace a su ficha) con el botón **Copiar y abrir el
  grupo**: abre el grupo de THE GARAGE (`garageGroup` en `web/src/app/config.ts`) y
  solo queda pegar y enviar. Los dueños tienen el mismo botón («Anunciar») en sus
  coches publicados. No se publica solo porque WhatsApp no permite que una web
  escriba en un grupo (los bots no oficiales incumplen sus normas y pueden hacer que
  bloqueen el número).
- **Retirar un coche** de El Garaje (SQL Editor):
  `select public.admin_set_hidden('<id>', true);` (los ids: `select id, brand, model from public.user_cars;`).
- **Fotos**: bucket público `garage` de Supabase Storage (lo crea `schema.sql`;
  WebP o JPEG, máx. 3 MB). Cada cuenta solo sube y borra en su carpeta. Al
  borrar un coche se borran sus fotos; si se borra una cuenta desde el panel,
  sus fotos quedan en Storage → `garage/<id del usuario>/` y hay que borrarlas a mano.
- `npm run test:pase` prueba también todo esto (quién puede ver, escribir,
  aprobar, reclamar, subir fotos…). En desarrollo, `/?pase-demo` permite probar
  el flujo entero (la cuenta demo es admin; las fotos no salen del navegador).

## Archivos subidos (Supabase Storage)

- Cada cuenta sube solo a su carpeta y con el nombre que genera la web. En `workshops`, solo
  los propietarios verificados y los admins; en `rewards`, solo los admins.
- **Límites por usuario** (archivos en total y al día) en la tabla `ts_storage.limits`. Cada
  foto son 2 archivos. Se cambian desde el SQL Editor:
  `update ts_storage.limits set max_files = 400 where bucket = 'garage';`
- **`claims` es privado:** esas fotos solo las leen los admins, con enlaces que caducan.
- Un archivo se borra cuando ya no lo usa ningún coche, perfil, anuncio, reseña o taller. La
  ruta de una foto que se ha enviado a revisión no se puede volver a usar.
- `npm run test:seguridad` prueba estas reglas, y las de mesas, apodos y perfiles privados.

## Ajustes

`web/src/app/config.ts`:

- `whatsappCommunity`: enlace de invitación (`https://chat.whatsapp.com/…`). Si se deja vacío, los botones de «Únete» llevan a la sección de comunidad.
- `instagram`: usuario del club, sin `@`.
- `newBadgeDays`, `garagePageSize`: días con la etiqueta «Nuevo» y fichas por página.
- `sponsor`: nombre y web del patrocinador que aparece en el pie («Web hecha por…»). Con `url` vacío no se muestra.
- `supabase`: URL y clave pública del proyecto del pase de temporada (ver arriba).

## Iconos

Son de Font Awesome en SVG: solo se incluyen los que se usan. Para añadir uno,
impórtalo y regístralo en `web/src/app/components/icon/icon.ts` y úsalo con
`<i appIcon="nombre"></i>`.

## Recursos

Si cambias el logo o las fotos de `Docs/`, regenera los recursos con `npm run assets`.
