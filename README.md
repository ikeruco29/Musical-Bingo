# Bingo musical

Bingo de canciones para jugar en red local: el ordenador hace de anfitrión (QR, música por sus altavoces, validación de líneas y bingos) y cada jugador usa su móvil como cartón.

## Puesta en marcha

```bash
npm install
npm run previews   # solo la primera vez (~9 min): busca los audios en iTunes y crea previews.json
npm start
```

- Anfitrión: abre `http://localhost:3000` en el ordenador.
- Jugadores: escanean el QR (o abren la dirección que aparece debajo, `http://<IP-del-ordenador>:3000/play`).

## Instalación desde cero en otro ordenador

Los audios solo hay que buscarlos una vez: el archivo `previews.json` se puede copiar a otro ordenador junto con el resto del proyecto.

### 1. En el ordenador donde ya funciona

1. Ejecuta `npm run previews` y espera a que diga "Listo" (~9 min).
2. Comprueba que en la carpeta `Bingo-Musica` está el archivo `previews.json`.
3. Copia **la carpeta `Bingo-Musica` entera** (con `node_modules` y `previews.json`) a un USB, o comprímela en un zip y envíala.

### 2. En el ordenador nuevo (solo la primera vez)

1. **Instala Node.js**: entra en https://nodejs.org, descarga la versión **LTS** e instálala pulsando "Siguiente" en todo.
2. **Pega la carpeta** `Bingo-Musica` donde quieras (por ejemplo, en el Escritorio).
3. Solo si la carpeta **no** tiene `node_modules` (por ejemplo, si la has descargado de GitHub): abre la ventana negra como se explica abajo y escribe `npm install` (necesita internet, se hace una vez).

### 3. Cada vez que se quiera jugar

1. Abre la carpeta `Bingo-Musica`.
2. Haz clic en la **barra de direcciones** del explorador de archivos (donde aparece la ruta de la carpeta), escribe `cmd` y pulsa Enter. Se abrirá una ventana negra.
3. En la ventana negra escribe `npm start` y pulsa Enter.
4. **La primera vez** aparecerá un aviso del Firewall de Windows: marca **"Redes privadas"** y pulsa **"Permitir acceso"**.
5. Abre Chrome o Edge y entra en **http://localhost:3000**. Verás el QR para que se unan los móviles.
6. **No cierres la ventana negra** mientras jugáis: cerrarla apaga el juego. Al terminar, ya puedes cerrarla.

### Si los móviles no consiguen conectarse

- Comprueba que los móviles están en **la misma wifi** que el ordenador.
- En Windows, ve a **Configuración → Red e Internet → Wi-Fi → (tu red)** y comprueba que está como **"Red privada"**. Si está como "pública", el firewall bloquea a los móviles.
- La dirección que aparece bajo el QR cambia según el ordenador y la red: es normal, el juego la detecta solo.

## Notas

- Los móviles deben estar conectados a la **misma wifi** que el ordenador.
- En **Windows**, la primera vez que arranques el servidor aparecerá un aviso del firewall: permite el acceso de Node.js a redes privadas, o los móviles no podrán conectarse.
- Si añades canciones al CSV, vuelve a ejecutar `npm run previews`: solo buscará las que falten.
- Los enlaces de audio son de Apple y, con el tiempo, alguno puede dejar de funcionar (el juego salta las canciones que fallan). Si fallan muchas, vuelve a ejecutar `npm run previews` y copia de nuevo `previews.json`.
- El estado de la partida vive en memoria: si reinicias el servidor, se pierde.
