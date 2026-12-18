<p align="center"><img src="icono.png" width="96" alt="Sweepy"></p>

# Sweepy

[![Revisar](https://github.com/derekqc/sweepy/actions/workflows/revisar.yml/badge.svg)](https://github.com/derekqc/sweepy/actions/workflows/revisar.yml)

Un organizador para tu música de Spotify. Revisas tus likes y tus playlists una canción a la vez: suena un pedazo y tú decides si se queda, si sale o a qué otras playlists va. Puedes elegir el orden (más viejas primero, por artista, al azar), usar un modo rápido de 15 segundos por canción y al final ver un resumen de lo que cambiaste. Funciona en el celular y en la computadora.

**App en línea:** https://sweepy-app.vercel.app · **Manual de uso:** https://sweepy-app.vercel.app/manual.html

## Qué hace

- Revisa tus likes o cualquiera de tus playlists, canción por canción.
- **Se queda**, **Fuera** o **Después** (la deja para el final sin decidir), con **Deshacer**.
- **Cómo revisar**: el orden en que salen (como está la lista, más viejas, más recientes, por artista o al azar) y un **modo rápido** de 15 segundos.
- **Resumen** al terminar: cuántas quedaron, salieron y se movieron, los artistas que más sacaste y las playlists que más recibieron.
- **Agregar a** otras playlists con un toque, o **mover** la canción manteniendo presionado.
- En la computadora, tres columnas: tus listas, la canción y los destinos, con volumen y modo enfoque (tecla F).
- Lo que sacas se guarda primero en una playlist «Sweepy · Papelera», por si te arrepientes.
- Recuerda qué canciones ya revisaste en cada lista, así que puedes cerrar y seguir después, en cualquier equipo.
- En la computadora la música suena en la página (Web Playback SDK). En el celular, Sweepy controla la app de Spotify (Spotify Connect).

## Cómo usarla

Spotify solo deja que una app en modo desarrollo la usen 5 personas, y cada una tiene que estar registrada por el dueño de la app. Hay dos formas de usar Sweepy:

### 1. Que te agregue el dueño

Si conoces a quien administra https://sweepy-app.vercel.app, pásale el correo de tu cuenta de Spotify para que te agregue. Necesitas Spotify Premium.

### 2. Con tu propio Client ID (sin esperar a nadie)

1. Entra a https://developer.spotify.com/dashboard con tu cuenta (necesitas Premium) y crea una app.
2. En **Redirect URIs** agrega `https://sweepy-app.vercel.app/` y marca **Web API** y **Web Playback SDK**.
3. Copia el **Client ID** de tu app.
4. Abre https://sweepy-app.vercel.app, toca **Usar otro Client ID**, pégalo y conéctate.
5. Para que la usen tus amigos, agrégalos en **User Management** de tu app (hasta 5).

El Client ID no es secreto: Sweepy usa el flujo PKCE de Spotify, que no necesita clave secreta.

## Montar tu propia copia

Es una página estática más una función serverless. No tiene dependencias ni paso de compilación.

1. Haz un fork y publícalo en [Vercel](https://vercel.com).
2. En el proyecto de Vercel, ve a **Storage**, crea una base **Upstash for Redis** (plan Free) y conéctala al proyecto. Vercel crea solo las variables `KV_REST_API_URL` y `KV_REST_API_TOKEN`.
3. En tu app de Spotify agrega como Redirect URI la dirección de tu copia, con la barra final.
4. Cambia la constante `CID` al inicio de `app.js` por tu Client ID.

Para probar sin cuenta ni base de datos, abre la página con `?demo=1` (agrega `&movil=1` para ver la versión de celular). El modo demo simula Spotify y el servidor dentro del navegador.

## Cómo está hecha

| Archivo                           | Qué es                                                      |
| --------------------------------- | ----------------------------------------------------------- |
| `index.html`, `app.js`, `app.css` | La app, en JavaScript sin frameworks                        |
| `api/avance.js`                   | Función que guarda el avance de cada persona en Redis       |
| `manual.html`, `privacidad.html`  | Manual de uso y política de privacidad                      |
| `vercel.json`                     | Encabezados de seguridad (CSP estricta, HSTS, sin referrer) |

**Datos y seguridad**

- El servidor guarda solo el id de usuario de Spotify y los códigos de las canciones revisadas por lista. No guarda nombres, correos ni permisos.
- Cada pedido al servidor lleva el permiso de Spotify de quien está conectado. El servidor le pregunta a Spotify de quién es, y así nadie puede leer ni cambiar el avance de otra persona.
- Las entradas se validan con listas cerradas de formatos y hay topes por persona.

## Desarrollo

No hace falta instalar nada para la app. Para revisar el código necesitas Node.js 22 o más reciente:

```sh
npm test         # pruebas del servidor de avance, con Redis y Spotify simulados
npm run formato  # ordena el código con Prettier
npm run revisar  # formato + pruebas, lo mismo que corre GitHub en cada cambio
```

## Autor y licencia

Hecha por **Derek Quinde**, 2026.

Se publica con la [PolyForm Noncommercial License 1.0.0](LICENSE.md): puedes usarla, estudiarla y modificarla para uso personal o sin fines de lucro. No se permite el uso comercial. Si quieres usarla con fines comerciales, escríbeme por GitHub.

Sweepy no está hecha ni respaldada por Spotify. Spotify es una marca de Spotify AB.
