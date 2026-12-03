// Capa de datos de la app, en Supabase.
// Al entrar se cargan todos los datos de la cuenta en memoria: las lecturas son
// inmediatas y cada cambio se guarda primero en Supabase y después en memoria.
import { createClient } from 'https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';

export const configurado = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
export const supabase = configurado ? createClient(SUPABASE_URL, SUPABASE_ANON_KEY) : null;

// Datos de la versión anterior, que guardaba en el navegador.
export const CLAVE_LOCAL = 'mapa-tiendas:v1';

let estado = { tiendas: [], productos: [], tiendaProductos: [] };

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
  id: r.id, nombre: r.nombre, direccion: r.direccion, lat: r.lat, lng: r.lng, tags: r.tags ?? [], creada: r.creada,
});
const aProducto = (r) => ({ id: r.id, nombre: r.nombre, creado: r.creado });
const aVinculo = (r) => ({
  tiendaId: r.tienda_id, productoId: r.producto_id, costo: r.costo == null ? null : Number(r.costo), agregado: r.agregado,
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

export const db = {
  async cargar() {
    const [tiendas, productos, vinculos] = await Promise.all([todo('tiendas'), todo('productos'), todo('tienda_productos')]);
    estado = { tiendas: tiendas.map(aTienda), productos: productos.map(aProducto), tiendaProductos: vinculos.map(aVinculo) };
  },

  tiendas: () => estado.tiendas,

  tienda: (id) => estado.tiendas.find((t) => t.id === id),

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

  // Crea o edita una tienda con su lista de productos.
  // productos: [{ nombre, costo, agregado? }] (costo puede ser null).
  // Al editar, un producto que ya estaba conserva su fecha; los nuevos llevan la de hoy.
  async guardarTienda({ id, nombre, direccion, lat, lng, tags, productos, creada }) {
    const ahora = new Date().toISOString();
    const filaTienda = { nombre, direccion, lat, lng, tags };
    if (!id && creada) filaTienda.creada = creada;

    const fila = id
      ? revisar(await supabase.from('tiendas').update(filaTienda).eq('id', id).select().single())
      : revisar(await supabase.from('tiendas').insert(filaTienda).select().single());
    const tienda = aTienda(fila);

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

  async moverTienda(id, lat, lng) {
    revisar(await supabase.from('tiendas').update({ lat, lng }).eq('id', id));
    const t = db.tienda(id);
    if (t) Object.assign(t, { lat, lng });
  },

  async borrarTienda(id) {
    revisar(await supabase.from('tiendas').delete().eq('id', id)); // sus productos por tienda se borran en cascada
    estado.tiendas = estado.tiendas.filter((t) => t.id !== id);
    estado.tiendaProductos = estado.tiendaProductos.filter((tp) => tp.tiendaId !== id);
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
    for (const t of datos.tiendas) {
      const productos = datos.tiendaProductos
        .filter((tp) => tp.tiendaId === t.id && nombreDe.has(tp.productoId))
        .map((tp) => ({ nombre: nombreDe.get(tp.productoId), costo: tp.costo ?? null, agregado: tp.agregado }));
      await db.guardarTienda({
        nombre: t.nombre, direccion: t.direccion, lat: t.lat, lng: t.lng, tags: t.tags ?? [], creada: t.creada, productos,
      });
      alAvanzar(++n, datos.tiendas.length);
    }
    return n;
  },
};
