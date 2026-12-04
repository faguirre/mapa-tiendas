# Mapa de tiendas

App para guardar tiendas en el mapa con los productos que se encuentran en
cada una (y su costo, opcional), y filtrar el mapa por producto, por el día en
que se agregó o por tag.

## Abrirla

Publicada en <https://faguirre.github.io/mapa-tiendas/> (GitHub Pages: cada
`git push` a `main` la actualiza en un par de minutos). En el celular:
abrirla y "Agregar a pantalla de inicio".

Para probar cambios en el computador antes de subirlos:

```powershell
python -m http.server 5181 --directory C:/Users/Fabian/Proyectos/mapa-tiendas
```

y abrir <http://localhost:5181>.

## Cómo funciona

- **+ Tienda**: nombre, teléfono (opcional, con botón de WhatsApp), hasta 3
  direcciones con su "Local" opcional para galerías (cada dirección es un pin),
  tags y, debajo, los productos (Enter en el
  costo abre la fila del siguiente). Los productos se crean solos en la tabla
  la primera vez y después se sugieren al escribir; los nuevos muestran la
  marca "nuevo".
- **Guardar y ubicar** busca la dirección en OpenStreetMap y pone el pin. Si
  no la encuentra, pide tocar el mapa. Desde el pin: editar o agregar
  productos, mover el pin o borrar la tienda.
- Cada producto guarda **el día en que se agregó a esa tienda**: el filtro de
  fechas usa ese día.
- Los costos aceptan `12990`, `12.990`, `$ 12.990` o `1.234,50`.

## Dónde quedan los datos

En Supabase, por cuenta: se entra con correo y contraseña y cada cuenta ve
solo lo suyo (reglas RLS de `supabase/esquema.sql`). Los datos del proyecto
van en `config.js` (URL y clave pública "anon"; nunca la "service_role").
Si el navegador tenía tiendas de la versión anterior (guardadas en el
navegador), al entrar la app ofrece subirlas una vez. **Descargar respaldo**
baja un `.json`; **Cargar respaldo** agrega sus tiendas a la cuenta.

## Archivos

| | |
|---|---|
| `index.html` | la página |
| `styles.css` | el diseño (computador y celular) |
| `app.js` | mapa, formulario, filtros |
| `db.js` | dónde y cómo se guardan los datos |

## Versión de los archivos

Cada vez que se cambia `app.js`, `db.js`, `config.js` o `styles.css`, sube el número `?v=` en `index.html`, `app.js` y `db.js` (el mismo en todos), para que los navegadores no sigan usando la copia vieja.
