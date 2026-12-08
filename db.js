// Capa de datos de la app, en Supabase.
// Al entrar se cargan todos los datos de la cuenta en memoria: las lecturas son
// inmediatas y cada cambio se guarda primero en Supabase y después en memoria.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js?v=20261208g';

export const configurado = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
export const supabase = configurado ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

// Datos de la versión anterior, que guardaba en el navegador.
export const CLAVE_LOCAL = 'mapa-tiendas:v1';

let estado = { tiendas: [], direcciones: [], productos: [], tiendaProductos: [], tareas: [], ordenes: [], ordenItems: [] };

// "Silla Gamer ", "silla gamer" y "sílla gamer" son el mismo producto.
export function normalizar(texto) {
  return String(texto ?? '')
    .trim()
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ');
}

function revisar({ data, error }) {
  if (error) throw new Error(error.message);
  return data;
}

// Supabase devuelve filas en snake_case; la app usa camelCase.
const aTienda = (r) => ({
  id: r.id, nombre: r.nombre, contactos: leerContactos(r), links: r.links ?? [], tags: r.tags ?? [], creada: r.creada,
});
const aDireccion = (r) => ({
  id: r.id, tiendaId: r.tienda_id, direccion: r.direccion, local: r.local ?? '', lat: r.lat, lng: r.lng, orden: r.orden,
  enMapa: r.en_mapa !== false, // false: la dirección no se dibuja en el mapa (ej. una bodega lejana)
});
// fecha es "AAAA-MM-DD" (día local, sin hora).
const aTarea = (r) => ({ id: r.id, texto: r.texto, fecha: r.fecha, tiendaId: r.tienda_id, hecha: r.hecha, creada: r.creada });
const aProducto = (r) => ({ id: r.id, nombre: r.nombre, imagen: r.imagen ?? null, creado: r.creado });
const aVinculo = (r) => ({
  tiendaId: r.tienda_id, productoId: r.producto_id, costo: r.costo == null ? null : Number(r.costo), agregado: r.agregado,
  embalaje: r.embalaje ?? '', // unidades por embalaje en este proveedor: "20" o "20-30"
});
const aOrden = (r) => ({ id: r.id, tareaId: r.tarea_id, tiendaId: r.tienda_id, estado: r.estado, creada: r.creada });
const aItem = (r) => ({
  id: r.id, ordenId: r.orden_id, productoId: r.producto_id, cantidad: Number(r.cantidad), precio: r.precio == null ? null : Number(r.precio),
});

// PostgREST entrega hasta 1000 filas por consulta: se pide por páginas.
async function todo(tabla) {
  const filas = [];
  for (let desde = 0; ; desde += 1000) {
    const pagina = revisar(await supabase.from(tabla).select('*').range(desde, desde + 999));
    filas.push(...pagina);
    if (pagina.length < 1000) return filas;
  }
}

function producto(id) {
  return estado.productos.find((p) => p.id === id);
}

function buscarProductoPorNombre(nombre) {
  const n = normalizar(nombre);
  return estado.productos.find((p) => normalizar(p.nombre) === n);
}

async function recargarProductos() {
  estado.productos = (await todo('productos')).map(aProducto);
}

// Devuelve los ids de los productos, creando en la tabla los que faltan.
async function idsDeProductos(nombres) {
  const faltan = [];
  for (const nombre of nombres) {
    if (!buscarProductoPorNombre(nombre) && !faltan.some((f) => normalizar(f) === normalizar(nombre))) faltan.push(nombre);
  }
  if (faltan.length) {
    const { data, error } = await supabase
      .from('productos')
      .insert(faltan.map((n) => ({ nombre: n.trim().replace(/\s+/g, ' '), nombre_normalizado: normalizar(n) })))
      .select();
    if (error) {
      // Otro dispositivo pudo crear el mismo producto recién: se recarga la tabla.
      if (error.code !== '23505') throw new Error(error.message);
      await recargarProductos();
      return idsDeProductos(nombres);
    }
    estado.productos.push(...data.map(aProducto));
  }
  return nombres.map((n) => buscarProductoPorNombre(n).id);
}

// Teléfonos de la tienda: [{ telefono, nombre }]. Las filas y respaldos viejos traen solo "telefono".
function leerContactos(r) {
  if (Array.isArray(r.contactos) && r.contactos.length) {
    return r.contactos
      .map((c) => ({ telefono: String(c?.telefono ?? '').trim(), nombre: String(c?.nombre ?? '').trim() }))
      .filter((c) => c.telefono);
  }
  return r.telefono ? [{ telefono: r.telefono, nombre: '' }] : [];
}

// ---------- Imágenes de productos ----------
// Bucket privado: se muestran con enlaces firmados que duran una semana (se renuevan al entrar).
const BUCKET = 'productos';
const urls = new Map(); // ruta del archivo -> enlace firmado

async function firmar(rutas) {
  if (!rutas.length) return;
  const { data, error } = await supabase.storage.from(BUCKET).createSignedUrls(rutas, 7 * 24 * 3600);
  if (error) return console.warn('No se pudieron cargar las imágenes:', error.message);
  for (const d of data) if (d.signedUrl) urls.set(d.path, d.signedUrl);
}

async function borrarArchivo(ruta) {
  if (!ruta) return;
  const { error } = await supabase.storage.from(BUCKET).remove([ruta]);
  if (error) console.warn('No se pudo borrar la imagen anterior:', error.message);
  urls.delete(ruta);
}

// Saca de memoria las órdenes (y sus productos) que la base ya borró en cascada.
function quitarOrdenesDeCache(cumple) {
  const ids = new Set(estado.ordenes.filter(cumple).map((o) => o.id));
  if (!ids.size) return;
  estado.ordenes = estado.ordenes.filter((o) => !ids.has(o.id));
  estado.ordenItems = estado.ordenItems.filter((i) => !ids.has(i.ordenId));
}

export const db = {
  async cargar() {
    const [tiendas, direcciones, productos, vinculos, tareas, ordenes, items] = await Promise.all(
      ['tiendas', 'direcciones', 'productos', 'tienda_productos', 'tareas', 'ordenes', 'orden_items'].map(todo),
    );
    estado = {
      tiendas: tiendas.map(aTienda),
      direcciones: direcciones.map(aDireccion),
      productos: productos.map(aProducto),
      tiendaProductos: vinculos.map(aVinculo),
      tareas: tareas.map(aTarea),
      ordenes: ordenes.map(aOrden),
      ordenItems: items.map(aItem),
    };
    await firmar(estado.productos.map((p) => p.imagen).filter(Boolean));
  },

  // ---------- Tareas ----------
  tareas: () => estado.tareas,

  async crearTarea({ texto, fecha, tiendaId }) {
    const fila = revisar(
      await supabase.from('tareas').insert({ texto, fecha, tienda_id: tiendaId ?? null }).select().single(),
    );
    const tarea = aTarea(fila);
    estado.tareas.push(tarea);
    return tarea;
  },

  // cambios: { texto?, fecha?, tiendaId?, hecha? }
  async actualizarTarea(id, cambios) {
    const fila = {};
    if ('texto' in cambios) fila.texto = cambios.texto;
    if ('fecha' in cambios) fila.fecha = cambios.fecha;
    if ('tiendaId' in cambios) fila.tienda_id = cambios.tiendaId ?? null;
    if ('hecha' in cambios) fila.hecha = cambios.hecha;
    const tarea = aTarea(revisar(await supabase.from('tareas').update(fila).eq('id', id).select().single()));
    estado.tareas = estado.tareas.map((t) => (t.id === id ? tarea : t));
    return tarea;
  },

  async borrarTarea(id) {
    revisar(await supabase.from('tareas').delete().eq('id', id)); // su orden de compra se borra en cascada
    estado.tareas = estado.tareas.filter((t) => t.id !== id);
    quitarOrdenesDeCache((o) => o.tareaId === id);
  },

  // ---------- Imágenes de productos ----------
  urlImagen: (productoId) => urls.get(producto(productoId)?.imagen) ?? null,

  // archivo: la imagen ya achicada (JPEG). Reemplaza la anterior.
  async subirImagen(productoId, archivo) {
    const { data: sesion } = await supabase.auth.getSession();
    const usuario = sesion.session?.user?.id;
    if (!usuario) throw new Error('la sesión se cerró: vuelve a entrar');
    const ruta = `${usuario}/${productoId}-${Date.now()}.jpg`;
    revisar(await supabase.storage.from(BUCKET).upload(ruta, archivo, { contentType: 'image/jpeg', cacheControl: '31536000' }));
    const { error } = await supabase.from('productos').update({ imagen: ruta }).eq('id', productoId);
    if (error) {
      await borrarArchivo(ruta);
      throw new Error(error.message);
    }
    const p = producto(productoId);
    const anterior = p.imagen;
    p.imagen = ruta;
    await firmar([ruta]);
    await borrarArchivo(anterior);
  },

  async quitarImagen(productoId) {
    const p = producto(productoId);
    if (!p?.imagen) return;
    revisar(await supabase.from('productos').update({ imagen: null }).eq('id', productoId));
    const anterior = p.imagen;
    p.imagen = null;
    await borrarArchivo(anterior);
  },

  // ---------- Órdenes de compra ----------
  ordenes: () => estado.ordenes,
  orden: (id) => estado.ordenes.find((o) => o.id === id),
  ordenDeTarea: (tareaId) => estado.ordenes.find((o) => o.tareaId === tareaId),

  // Los productos de la orden, con su nombre.
  itemsDeOrden: (ordenId) =>
    estado.ordenItems
      .filter((i) => i.ordenId === ordenId)
      .map((i) => ({ ...i, producto: producto(i.productoId) }))
      .filter((i) => i.producto),

  // Total en plata, unidades y cuántos productos no tienen costo.
  totalOrden(ordenId) {
    const items = estado.ordenItems.filter((i) => i.ordenId === ordenId);
    return {
      productos: items.length,
      unidades: items.reduce((s, i) => s + i.cantidad, 0),
      total: items.reduce((s, i) => s + (i.precio ?? 0) * i.cantidad, 0),
      sinPrecio: items.filter((i) => i.precio == null).length,
    };
  },

  // items: [{ productoId, cantidad, precio }] — reemplaza los productos de la orden.
  async guardarOrden({ id, tareaId, tiendaId, estado: estadoOrden, items }) {
    const orden = aOrden(
      revisar(
        id
          ? await supabase.from('ordenes').update({ estado: estadoOrden }).eq('id', id).select().single()
          : await supabase.from('ordenes').insert({ tarea_id: tareaId, tienda_id: tiendaId, estado: estadoOrden }).select().single(),
      ),
    );
    // Primero se guardan los productos nuevos o cambiados y después se sacan los que ya no van,
    // así un corte a la mitad nunca deja la orden vacía.
    let guardados = [];
    if (items.length) {
      guardados = revisar(
        await supabase
          .from('orden_items')
          .upsert(
            items.map((i) => ({ orden_id: orden.id, producto_id: i.productoId, cantidad: i.cantidad, precio: i.precio })),
            { onConflict: 'orden_id,producto_id' },
          )
          .select(),
      ).map(aItem);
    }
    const borrar = supabase.from('orden_items').delete().eq('orden_id', orden.id);
    revisar(await (items.length ? borrar.not('producto_id', 'in', `(${items.map((i) => i.productoId).join(',')})`) : borrar));

    estado.ordenes = [...estado.ordenes.filter((o) => o.id !== orden.id), orden];
    estado.ordenItems = [...estado.ordenItems.filter((i) => i.ordenId !== orden.id), ...guardados];
    return orden;
  },

  async borrarOrden(id) {
    revisar(await supabase.from('ordenes').delete().eq('id', id));
    quitarOrdenesDeCache((o) => o.id === id);
  },

  tiendas: () => estado.tiendas,

  tienda: (id) => estado.tiendas.find((t) => t.id === id),

  // Hasta 3 por tienda, en el orden del formulario.
  direccionesDe: (tiendaId) =>
    estado.direcciones.filter((d) => d.tiendaId === tiendaId).sort((a, b) => a.orden - b.orden),

  direccion: (id) => estado.direcciones.find((d) => d.id === id),
  // Las que se dibujan en el mapa (las demás siguen en la tienda, pero no se marcan ni cuentan al encuadrar).
  direccionesEnMapa: (tiendaId) => db.direccionesDe(tiendaId).filter((d) => d.enMapa),

  productos: () => [...estado.productos].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),

  existeProducto: (nombre) => Boolean(buscarProductoPorNombre(nombre)),

  // Los productos de una tienda, con el día en que se agregaron y el costo.
  productosDeTienda: (tiendaId) =>
    estado.tiendaProductos
      .filter((tp) => tp.tiendaId === tiendaId && producto(tp.productoId))
      .map((tp) => ({ ...tp, producto: producto(tp.productoId) }))
      .sort((a, b) => a.producto.nombre.localeCompare(b.producto.nombre, 'es')),

  // Para la pestaña Productos: en cuántas tiendas está y su costo más bajo.
  resumenProductos: () =>
    db.productos().map((p) => {
      const vinculos = estado.tiendaProductos.filter((tp) => tp.productoId === p.id);
      const costos = vinculos.map((v) => v.costo).filter((c) => c != null);
      return { ...p, tiendas: vinculos.length, costoMin: costos.length ? Math.min(...costos) : null };
    }),

  tags: () => [...new Set(estado.tiendas.flatMap((t) => t.tags))].sort((a, b) => a.localeCompare(b, 'es')),

  // Crea o edita una tienda con sus direcciones y su lista de productos.
  // direcciones: [{ id?, direccion, local, lat, lng, enMapa? }] (1 a 3).
  // productos: [{ nombre, costo, agregado? }] (costo puede ser null).
  // Al editar, un producto que ya estaba conserva su fecha; los nuevos llevan la de hoy.
  async guardarTienda({ id, nombre, contactos = [], links = [], tags, direcciones, productos, creada }) {
    const ahora = new Date().toISOString();
    // "telefono" queda con el primero, para las copias viejas de la app.
    const filaTienda = { nombre, contactos, telefono: contactos[0]?.telefono || null, links, tags };
    if (!id && creada) filaTienda.creada = creada;

    const fila = id
      ? revisar(await supabase.from('tiendas').update(filaTienda).eq('id', id).select().single())
      : revisar(await supabase.from('tiendas').insert(filaTienda).select().single());
    const tienda = aTienda(fila);

    // Direcciones: se borran las quitadas antes de agregar (el máximo es 3).
    const previas = db.direccionesDe(tienda.id);
    const quedan = new Set(direcciones.map((d) => d.id).filter(Boolean));
    const borrar = previas.filter((d) => !quedan.has(d.id)).map((d) => d.id);
    if (borrar.length) revisar(await supabase.from('direcciones').delete().in('id', borrar));
    const guardadas = [];
    for (const [orden, d] of direcciones.entries()) {
      const datos = { direccion: d.direccion, local: d.local || null, lat: d.lat, lng: d.lng, orden, en_mapa: d.enMapa !== false };
      const r = previas.some((p) => p.id === d.id)
        ? await supabase.from('direcciones').update(datos).eq('id', d.id).select().single()
        : await supabase.from('direcciones').insert({ ...datos, tienda_id: tienda.id }).select().single();
      guardadas.push(aDireccion(revisar(r)));
    }
    estado.direcciones = [...estado.direcciones.filter((d) => d.tiendaId !== tienda.id), ...guardadas];

    // Una fila por producto: si se repite en el formulario, gana la última.
    const ids = await idsDeProductos(productos.map((p) => p.nombre));
    const porProducto = new Map();
    productos.forEach((p, i) => porProducto.set(ids[i], p));

    const anteriores = estado.tiendaProductos.filter((tp) => tp.tiendaId === tienda.id);
    const quitados = anteriores.filter((tp) => !porProducto.has(tp.productoId)).map((tp) => tp.productoId);
    if (quitados.length) {
      revisar(await supabase.from('tienda_productos').delete().eq('tienda_id', tienda.id).in('producto_id', quitados));
    }

    const nuevos = [...porProducto].map(([productoId, p]) => {
      const previo = anteriores.find((tp) => tp.productoId === productoId);
      return {
        tienda_id: tienda.id,
        producto_id: productoId,
        costo: p.costo,
        embalaje: p.embalaje || null,
        agregado: previo ? previo.agregado : p.agregado ?? ahora,
      };
    });
    const guardados = nuevos.length
      ? revisar(await supabase.from('tienda_productos').upsert(nuevos, { onConflict: 'tienda_id,producto_id' }).select())
      : [];

    estado.tiendas = [...estado.tiendas.filter((t) => t.id !== tienda.id), tienda];
    estado.tiendaProductos = [
      ...estado.tiendaProductos.filter((tp) => tp.tiendaId !== tienda.id),
      ...guardados.map(aVinculo),
    ];
    return tienda;
  },

  // Cambia el nombre en todas las tiendas a la vez (es el mismo producto).
  async renombrarProducto(id, nombre) {
    const limpio = nombre.trim().replace(/\s+/g, ' ');
    const otro = buscarProductoPorNombre(limpio);
    if (otro && otro.id !== id) throw new Error(`ya existe un producto llamado "${otro.nombre}"`);
    const { data, error } = await supabase
      .from('productos')
      .update({ nombre: limpio, nombre_normalizado: normalizar(limpio) })
      .eq('id', id)
      .select()
      .single();
    if (error) throw new Error(error.code === '23505' ? 'ya existe un producto con ese nombre' : error.message);
    Object.assign(producto(id), aProducto(data));
  },

  // Solo se borra si no está en ninguna tienda (la base también lo impide).
  async borrarProducto(id) {
    const enUso = 'está en alguna tienda: primero sácalo de esas tiendas';
    const enOrden = 'está en alguna orden de compra';
    if (estado.tiendaProductos.some((tp) => tp.productoId === id)) throw new Error(enUso);
    if (estado.ordenItems.some((i) => i.productoId === id)) throw new Error(enOrden);
    const { error } = await supabase.from('productos').delete().eq('id', id);
    if (error) throw new Error(error.code === '23503' ? 'está en alguna tienda u orden de compra' : error.message);
    const ruta = producto(id)?.imagen;
    estado.productos = estado.productos.filter((p) => p.id !== id);
    await borrarArchivo(ruta);
  },

  async moverDireccion(id, lat, lng) {
    revisar(await supabase.from('direcciones').update({ lat, lng }).eq('id', id));
    const d = db.direccion(id);
    if (d) Object.assign(d, { lat, lng });
  },

  async borrarTienda(id) {
    revisar(await supabase.from('tiendas').delete().eq('id', id)); // direcciones y productos por tienda se borran en cascada
    estado.tiendas = estado.tiendas.filter((t) => t.id !== id);
    estado.direcciones = estado.direcciones.filter((d) => d.tiendaId !== id);
    // Sus tareas quedan sin tienda (en la base lo hace "on delete set null").
    estado.tareas = estado.tareas.map((t) => (t.tiendaId === id ? { ...t, tiendaId: null } : t));
    estado.tiendaProductos = estado.tiendaProductos.filter((tp) => tp.tiendaId !== id);
    quitarOrdenesDeCache((o) => o.tiendaId === id); // sus órdenes de compra se borran en cascada
  },

  // Respaldo: el mismo formato que la versión que guardaba en el navegador.
  exportar: () => JSON.stringify(estado, null, 2),

  // Agrega a la cuenta las tiendas de un respaldo (no borra nada de lo que hay).
  // Devuelve cuántas tiendas subió.
  async importar(texto, alAvanzar = () => {}) {
    const datos = typeof texto === 'string' ? JSON.parse(texto) : texto;
    if (!Array.isArray(datos.tiendas) || !Array.isArray(datos.productos) || !Array.isArray(datos.tiendaProductos)) {
      throw new Error('El archivo no es un respaldo de esta app.');
    }
    const nombreDe = new Map(datos.productos.map((p) => [p.id, p.nombre]));
    let n = 0;
    const idNuevo = new Map(); // id de la tienda en el respaldo -> id nuevo
    for (const t of datos.tiendas) {
      const productos = datos.tiendaProductos
        .filter((tp) => tp.tiendaId === t.id && nombreDe.has(tp.productoId))
        .map((tp) => ({ nombre: nombreDe.get(tp.productoId), costo: tp.costo ?? null, embalaje: tp.embalaje ?? '', agregado: tp.agregado }));
      // Los respaldos viejos traen una sola dirección dentro de la tienda.
      const direcciones = Array.isArray(datos.direcciones)
        ? datos.direcciones
            .filter((d) => d.tiendaId === t.id)
            .sort((a, b) => a.orden - b.orden)
            .slice(0, 3)
            .map(({ direccion, local, lat, lng, enMapa }) => ({ direccion, local, lat, lng, enMapa }))
        : [{ direccion: t.direccion, local: '', lat: t.lat, lng: t.lng }];
      const nueva = await db.guardarTienda({
        nombre: t.nombre, contactos: leerContactos(t).slice(0, 5), links: t.links ?? [], tags: t.tags ?? [], creada: t.creada,
        direcciones, productos,
      });
      idNuevo.set(t.id, nueva.id);
      alAvanzar(++n, datos.tiendas.length);
    }
    const tareaNueva = new Map(); // id de la tarea en el respaldo -> id nuevo
    for (const tarea of datos.tareas ?? []) {
      const nueva = await db.crearTarea({ texto: tarea.texto, fecha: tarea.fecha, tiendaId: idNuevo.get(tarea.tiendaId) ?? null });
      if (tarea.hecha) await db.actualizarTarea(nueva.id, { hecha: true });
      tareaNueva.set(tarea.id, nueva.id);
    }
    for (const o of datos.ordenes ?? []) {
      const tareaId = tareaNueva.get(o.tareaId);
      const tiendaId = idNuevo.get(o.tiendaId);
      if (!tareaId || !tiendaId) continue;
      const items = (datos.ordenItems ?? []).filter((i) => i.ordenId === o.id && nombreDe.has(i.productoId));
      const ids = await idsDeProductos(items.map((i) => nombreDe.get(i.productoId)));
      await db.guardarOrden({
        tareaId, tiendaId, estado: o.estado,
        items: items.map((i, k) => ({ productoId: ids[k], cantidad: i.cantidad, precio: i.precio ?? null })),
      });
    }
    return n;
  },
};
