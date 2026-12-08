import { db, normalizar, supabase, configurado, CLAVE_LOCAL } from './db.js?v=20261208g';
import { CODIGO_PAIS } from './config.js?v=20261208g';

// ---------- Utilidades ----------
const $ = (sel) => document.querySelector(sel);

const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Día local en formato AAAA-MM-DD (para comparar con los <input type="date">).
const dia = (fecha) => new Date(fecha).toLocaleDateString('sv-SE');
const hoy = () => dia(new Date());
const haceDias = (n) => dia(new Date(Date.now() - n * 86400000));

function fmtFecha(iso) {
  const d = new Date(iso);
  const opciones = { day: 'numeric', month: 'short' };
  if (d.getFullYear() !== new Date().getFullYear()) opciones.year = 'numeric';
  return d.toLocaleDateString(undefined, opciones);
}

// Fechas de tareas: "AAAA-MM-DD" como día local (sin desfase de zona horaria).
const aFechaLocal = (s) => {
  const [y, m, d] = s.split('-').map(Number);
  return new Date(y, m - 1, d);
};
const sumarDias = (s, n) => {
  const f = aFechaLocal(s);
  f.setDate(f.getDate() + n);
  return dia(f);
};
function nombreDia(s) {
  if (s === hoy()) return 'Hoy';
  if (s === sumarDias(hoy(), 1)) return 'Mañana';
  if (s === sumarDias(hoy(), -1)) return 'Ayer';
  const f = aFechaLocal(s);
  const opciones = { weekday: 'short', day: 'numeric', month: 'short' };
  if (f.getFullYear() !== new Date().getFullYear()) opciones.year = 'numeric';
  return f.toLocaleDateString('es', opciones);
}

const fmtNumero = new Intl.NumberFormat('es-CL', { maximumFractionDigits: 2 });
const fmtCosto = (n) => (n == null ? '' : '$' + fmtNumero.format(n));

// Acepta "12990", "12.990", "$ 12.990", "1.200.000", "12,5" o "1.234,50".
function leerCosto(texto) {
  let t = String(texto).replace(/[\s$]/g, '');
  if (!t) return null;
  const punto = t.lastIndexOf('.');
  const coma = t.lastIndexOf(',');
  let decimal = null;
  if (punto >= 0 && coma >= 0) {
    decimal = punto > coma ? '.' : ',';
  } else if (punto >= 0 || coma >= 0) {
    const sep = punto >= 0 ? '.' : ',';
    const partes = t.split(sep);
    // Un solo separador seguido de 3 dígitos es de miles (12.990); si no, es decimal (12,5).
    if (partes.length === 2 && partes[1].length !== 3) decimal = sep;
  }
  if (decimal) {
    const miles = decimal === '.' ? ',' : '.';
    t = t.split(miles).join('').replace(decimal, '.');
  } else {
    t = t.replace(/[.,]/g, '');
  }
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : NaN;
}

// Enlace de WhatsApp: "+56 9 1234 5678" o "9 1234 5678" (se le pone CODIGO_PAIS).
function enlaceWhatsApp(telefono) {
  const t = String(telefono ?? '').trim();
  if (!t) return null;
  let d = t.replace(/\D/g, '');
  if (t.startsWith('00')) d = d.slice(2);
  const internacional = t.startsWith('+') || t.startsWith('00') || (d.startsWith(CODIGO_PAIS) && d.length >= CODIGO_PAIS.length + 9);
  if (!internacional) d = CODIGO_PAIS + d.replace(/^0+/, '');
  return d.length >= 8 ? `https://wa.me/${d}` : null;
}

// Un enlace de WhatsApp por teléfono: "💬 Juan · +56 9 1234 5678" o "💬 WhatsApp +56 9 …".
const htmlWhatsApp = (tienda) =>
  tienda.contactos
    .map((c) => {
      const url = enlaceWhatsApp(c.telefono);
      const texto = `💬 ${c.nombre ? `${esc(c.nombre)} ·` : 'WhatsApp'} ${esc(c.telefono)}`;
      return url ? `<a class="wa" href="${url}" target="_blank" rel="noopener">${texto}</a>` : '';
    })
    .join('');

// Links: se acepta "instagram.com/tienda", "www.tienda.cl" o la dirección completa.
function normalizarLink(texto) {
  let t = String(texto ?? '').trim();
  if (!t) return null;
  if (!/^https?:\/\//i.test(t)) t = `https://${t}`;
  try {
    const u = new URL(t);
    return u.hostname.includes('.') ? u.href : null;
  } catch {
    return null;
  }
}

const REDES = [
  [/(^|\.)instagram\.com$/, '📷', 'Instagram'],
  [/(^|\.)tiktok\.com$/, '🎵', 'TikTok'],
  [/(^|\.)(facebook|fb)\.com$/, '📘', 'Facebook'],
  [/(^|\.)(youtube\.com|youtu\.be)$/, '▶️', 'YouTube'],
  [/(^|\.)(x|twitter)\.com$/, '𝕏', 'X'],
  [/(^|\.)mercadolibre\./, '🛒', 'Mercado Libre'],
  [/(^|\.)(wa\.me|whatsapp\.com)$/, '💬', 'WhatsApp'],
];

function etiquetaLink(url) {
  const host = new URL(url).hostname.replace(/^www\./, '');
  const red = REDES.find(([re]) => re.test(host));
  return red ? `${red[1]} ${red[2]}` : `🌐 ${host}`;
}

const htmlLinks = (tienda) =>
  tienda.links.length
    ? `<div class="links">${tienda.links
        .map((u) => `<a href="${esc(u)}" target="_blank" rel="noopener">${esc(etiquetaLink(u))}</a>`)
        .join('')}</div>`
    : '';

// "📦 20-30 por embalaje" (el embalaje es de cada proveedor).
const htmlEmbalaje = (embalaje) => (embalaje ? `<span class="embalaje">📦 ${esc(embalaje)} por embalaje</span>` : '');

const textoLocal = (local) => (/^local\b/i.test(local) ? local : `Local ${local}`);
// Enlace que abre la app de mapas del teléfono buscando la dirección escrita (para navegar hasta ahí).
// iPhone: Mapas de Apple. Android: la app de mapas predeterminada (Google Maps, Waze…). Computador: Google Maps.
function urlMapas(d) {
  const q = encodeURIComponent(d.direccion);
  const ua = navigator.userAgent;
  const esIOS = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  if (esIOS) return `https://maps.apple.com/?q=${q}`;
  if (/Android/.test(ua)) return `geo:0,0?q=${q}`;
  return `https://www.google.com/maps/search/?api=1&query=${q}`;
}
const linkDireccion = (d) => {
  const url = urlMapas(d);
  const destino = url.startsWith('http') ? ' target="_blank" rel="noopener"' : '';
  return `<a class="dir-link" href="${esc(url)}"${destino} title="Abrir en la app de mapas">🧭 ${textoDireccion(d)}</a>`;
};

const textoDireccion = (d) =>
  d.local ? `${esc(d.direccion)} · <span class="local">${esc(textoLocal(d.local))}</span>` : esc(d.direccion);

// ---------- Mapa ----------
const mapa = L.map('mapa', { zoomControl: true, attributionControl: false }).setView([-15, -65], 3);
L.control.attribution({ position: 'topright', prefix: false }).addTo(mapa);
const esMovil = () => matchMedia('(max-width: 760px)').matches;
L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
  maxZoom: 19,
  attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
}).addTo(mapa);
const grupo = L.markerClusterGroup({ showCoverageOnHover: false, maxClusterRadius: 45 });
mapa.addLayer(grupo);
const marcadores = new Map(); // id de dirección -> marcador

// Busca la dirección en OpenStreetMap (Nominatim). Prioriza la zona que se ve en el mapa.
async function geocodificar(direccion) {
  const params = new URLSearchParams({ q: direccion, format: 'jsonv2', limit: '1', 'accept-language': 'es' });
  if (mapa.getZoom() >= 8) {
    const b = mapa.getBounds();
    params.set('viewbox', [b.getWest(), b.getNorth(), b.getEast(), b.getSouth()].join(','));
  }
  const r = await fetch(`https://nominatim.openstreetmap.org/search?${params}`);
  if (!r.ok) throw new Error(`El buscador de direcciones respondió ${r.status}`);
  const [hit] = await r.json();
  return hit ? { lat: Number(hit.lat), lng: Number(hit.lon) } : null;
}

// Modo "toca el mapa": devuelve el punto tocado, o null si se cancela.
let ubicando = null;
function pedirPuntoEnMapa(texto) {
  $('#aviso-texto').textContent = texto;
  $('#aviso-ubicar').hidden = false;
  document.body.classList.add('ubicando');
  return new Promise((resolver) => {
    ubicando = (punto) => {
      ubicando = null;
      $('#aviso-ubicar').hidden = true;
      document.body.classList.remove('ubicando');
      resolver(punto);
    };
  });
}
mapa.on('click', (e) => ubicando?.({ lat: e.latlng.lat, lng: e.latlng.lng }));
$('#btn-cancelar-ubicar').addEventListener('click', () => ubicando?.(null));

// ---------- Filtros ----------
function leerFiltros() {
  return { producto: buscable($('#f-tienda').value) }; // busca en la tienda y en sus productos
}

// Para buscar: sin tildes, mayúsculas ni signos ("Sra. Li" se encuentra con "sra li").
const buscable = (texto) => normalizar(texto).replace(/[^a-z0-9]+/g, ' ').trim();
const coincideProducto = (f, nombre) => !f.producto || buscable(nombre).includes(f.producto);

// Lo que se busca de la tienda misma: nombre, direcciones, locales, tags y contactos.
const textoDeTienda = (tienda) =>
  buscable(
    [
      tienda.nombre,
      ...db.direccionesDe(tienda.id).flatMap((d) => [d.direccion, d.local]),
      ...tienda.tags,
      ...tienda.contactos.map((c) => c.nombre),
    ].join(' '),
  );
const coincideTienda = (tienda, f) => !f.producto || textoDeTienda(tienda).includes(f.producto);

// La búsqueda coincide con la tienda misma o con alguno de sus productos.
function cumpleFiltros(tienda, f) {
  if (coincideTienda(tienda, f)) return true;
  return db.productosDeTienda(tienda.id).some((v) => coincideProducto(f, v.producto.nombre));
}

function tiendasFiltradas() {
  const f = leerFiltros();
  return db
    .tiendas()
    .filter((t) => cumpleFiltros(t, f))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

// ---------- Dibujar ----------
const htmlFueraDelMapa = ' <span class="fuera-mapa">· no se muestra en el mapa</span>';

function htmlPopup(tienda, dir) {
  const f = leerFiltros();
  const otras = db.direccionesDe(tienda.id).filter((d) => d.id !== dir.id);
  const filas = db
    .productosDeTienda(tienda.id)
    .map((v) => {
      const marca = f.producto && !coincideTienda(tienda, f) && coincideProducto(f, v.producto.nombre);
      return `<tr>
        <td>${db.urlImagen(v.productoId) ? htmlFoto(v.productoId, 'mini', false) : ''}${marca ? `<span class="marca">${esc(v.producto.nombre)}</span>` : esc(v.producto.nombre)}${htmlEmbalaje(v.embalaje)}</td>
        <td class="num">${fmtCosto(v.costo)}</td>
        <td class="fecha">${fmtFecha(v.agregado)}</td>
      </tr>`;
    })
    .join('');
  return `<div class="popup">
    <h3>${esc(tienda.nombre)}</h3>
    <div class="dir">${linkDireccion(dir)}${dir.enMapa ? '' : htmlFueraDelMapa}</div>
    ${otras.length ? `<div class="dir">También en:</div><ul class="otras">${otras.map((d) => `<li>${linkDireccion(d)}${d.enMapa ? '' : htmlFueraDelMapa}</li>`).join('')}</ul>` : ''}
    ${htmlWhatsApp(tienda)}
    ${htmlLinks(tienda)}
    <div>${tienda.tags.map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</div>
    ${htmlTareasPopup(tienda)}
    ${filas ? `<table>${filas}</table>` : '<p class="vacio">Sin productos todavía.</p>'}
    <div class="botones">
      <button data-accion="tarea" data-id="${tienda.id}">+ Tarea</button>
      <button data-accion="orden" data-id="${tienda.id}">🧾 Orden de compra</button>
      <button data-accion="editar" data-id="${tienda.id}">Editar / agregar productos</button>
      <button data-accion="mover" data-id="${tienda.id}" data-dir="${dir.id}">Mover pin</button>
      <button data-accion="borrar" data-id="${tienda.id}" class="peligro">Borrar</button>
    </div>
  </div>`;
}

// En la pestaña Tareas, las tareas que se están viendo; si no, las pendientes.
function htmlTareasPopup(tienda) {
  const tareas = (pestanaActiva === 'tareas' ? tareasVisibles() : db.tareas().filter((t) => !t.hecha)).filter(
    (t) => t.tiendaId === tienda.id,
  );
  if (!tareas.length) return '';
  return `<div class="tareas-popup">${tareas
    .map((t) => `<div class="${t.hecha ? 'hecha' : ''}">📝 ${esc(t.texto)} <span class="fecha">· ${esc(nombreDia(t.fecha))}</span></div>`)
    .join('')}</div>`;
}

// En el celular el popup no puede quedar escondido detrás de la hoja de abajo.
function opcionesPopup() {
  const ancho = Math.min(320, innerWidth - 60);
  const abajo = esMovil() ? $('#panel').offsetHeight + 16 : 16;
  return { maxWidth: ancho, minWidth: Math.min(240, ancho), autoPanPaddingTopLeft: [16, 60], autoPanPaddingBottomRight: [16, abajo] };
}

function render() {
  // Sugerencias del formulario y del filtro.
  $('#lista-productos').innerHTML = db.productos().map((p) => `<option value="${esc(p.nombre)}"></option>`).join('');

  // Pines: en Tareas y Órdenes, solo los proveedores de lo que se está viendo.
  const modoTareas = pestanaActiva === 'tareas';
  const visibles = tiendasFiltradas();
  const enMapa = tiendasEnMapa();
  grupo.clearLayers();
  marcadores.clear();
  quitarPinSuelto();
  for (const t of enMapa) {
    for (const d of db.direccionesEnMapa(t.id)) {
      const m = L.marker([d.lat, d.lng], { title: t.nombre }).bindPopup(() => htmlPopup(t, d), opcionesPopup());
      marcadores.set(d.id, m);
      grupo.addLayer(m);
    }
  }

  // Lista.
  const total = db.tiendas().length;
  const nTareas = tareasVisibles().filter((t) => !t.hecha).length;
  $('#resumen').textContent = modoTareas
    ? `· ${nTareas} pendiente${nTareas === 1 ? '' : 's'}`
    : pestanaActiva === 'ordenes'
      ? `· ${plural(ordenesVisibles().length, 'orden', 'órdenes')}`
      : total
      ? `· ${visibles.length === total ? total : `${visibles.length} de ${total}`}`
      : '';
  $('#conteo').textContent = total
    ? visibles.length === total
      ? `${total} tienda${total === 1 ? '' : 's'}`
      : `${visibles.length} de ${total} tiendas`
    : '';
  const f = leerFiltros();
  $('#lista-tiendas').innerHTML = total
    ? visibles
        .map((t) => {
          const prods = db.productosDeTienda(t.id);
          // Si se encontró por un producto, se muestran primero los que coinciden.
          const relevantes = coincideTienda(t, f) ? prods : prods.filter((v) => coincideProducto(f, v.producto.nombre));
          const nombres = relevantes
            .slice(0, 4)
            .map((v) => `${esc(v.producto.nombre)}${v.costo != null ? ` <b class="costo">${fmtCosto(v.costo)}</b>` : ''}`)
            .join(', ');
          const extra = relevantes.length > 4 ? ` y ${relevantes.length - 4} más` : '';
          const dirs = db.direccionesDe(t.id);
          const masDirs = dirs.length > 1 ? ` <span class="chip">+${dirs.length - 1} dirección${dirs.length > 2 ? 'es' : ''}</span>` : '';
          return `<li data-id="${t.id}">
            <div class="nombre">${esc(t.nombre)}</div>
            <div class="dir">${dirs[0] ? linkDireccion(dirs[0]) + (dirs[0].enMapa ? '' : htmlFueraDelMapa) : ''}${masDirs}</div>
            ${htmlWhatsApp(t)}
            ${htmlLinks(t)}
            ${prods.length ? `<div class="prods">${nombres}${extra}</div>` : ''}
            ${t.tags.map((tag) => `<span class="chip">${esc(tag)}</span>`).join('')}
          </li>`;
        })
        .join('')
    : '<li class="vacio" style="border:0;cursor:default">Todavía no hay tiendas. Toca <b>+ Tienda</b> para agregar la primera.</li>';

  renderTablaProductos();
  renderTareas();
  renderOrdenes();
}

// Tabla de productos, filtrada por lo que se escribe en su buscador.
function renderTablaProductos() {
  const todos = db.resumenProductos();
  const q = buscable($('#f-buscar-prod').value);
  const resumen = q ? todos.filter((p) => buscable(p.nombre).includes(q)) : todos;
  $('#conteo-productos').textContent = q && todos.length ? `${resumen.length} de ${todos.length} productos` : '';
  $('#tabla-productos').innerHTML = resumen.length
    ? resumen
        .map(
          (p) => `<tr data-id="${p.id}" data-nombre="${esc(p.nombre)}">
            <td class="col-nombre"><span class="prod-celda">${htmlFoto(p.id)}<span>${esc(p.nombre)}</span></span></td><td>${p.tiendas}</td><td>${fmtCosto(p.costoMin)}</td>
            <td class="acciones-prod">
              <button type="button" class="btn-mini" data-accion="renombrar" aria-label="Cambiar nombre">✏️</button>
              ${p.tiendas ? '' : '<button type="button" class="btn-mini" data-accion="borrar-prod" aria-label="Borrar producto">🗑️</button>'}
            </td>
          </tr>`,
        )
        .join('')
    : `<tr><td colspan="4" class="vacio">${todos.length ? 'Ningún producto coincide con la búsqueda.' : 'Sin productos todavía.'}</td></tr>`;
}

$('#f-buscar-prod').addEventListener('input', renderTablaProductos);

function tiendasEnMapa() {
  if (pestanaActiva === 'tareas') return tiendasDeTareas();
  if (pestanaActiva === 'ordenes') return tiendasDeOrdenes();
  return tiendasFiltradas();
}

function encuadrar(tiendas) {
  const puntos = tiendas.flatMap((t) => db.direccionesEnMapa(t.id)).map((d) => [d.lat, d.lng]);
  if (!puntos.length) return;
  if (puntos.length === 1) {
    // Al abrir la app el mapa todavía no tiene zoom (getZoom() daría undefined).
    const zoomActual = mapa._loaded ? mapa.getZoom() : 0;
    mapa.setView(puntos[0], Math.max(zoomActual, 15));
  } else {
    mapa.fitBounds(L.latLngBounds(puntos), { padding: [40, 40], maxZoom: 16 });
  }
}

// Pin de una dirección que no está en el mapa: aparece solo mientras se mira y se va al cerrar su popup.
let pinSuelto = null;
function quitarPinSuelto() {
  if (pinSuelto) mapa.removeLayer(pinSuelto);
  pinSuelto = null;
}

// Abre el pin de una dirección (o el de la primera dirección de la tienda que está en el mapa).
function mostrarTienda(id, direccionId = null) {
  const dirs = db.direccionesDe(id);
  const dir = direccionId ? db.direccion(direccionId) : dirs.find((d) => d.enMapa) ?? dirs[0];
  if (!dir) return;
  const m = marcadores.get(dir.id);
  if (!m && !dir.enMapa) {
    // Dirección fuera del mapa (ej. una bodega lejana): se muestra igual, con un pin pálido de paso.
    const tienda = db.tienda(id);
    quitarPinSuelto();
    cerrarPanelEnMovil();
    const pin = L.marker([dir.lat, dir.lng], { title: tienda.nombre, opacity: 0.6 })
      .bindPopup(() => htmlPopup(tienda, dir), opcionesPopup())
      .addTo(mapa);
    pin.on('popupclose', () => pinSuelto === pin && quitarPinSuelto());
    pinSuelto = pin;
    mapa.setView(pin.getLatLng(), Math.max(mapa.getZoom(), 16));
    pin.openPopup();
    return;
  }
  if (!m) return;
  cerrarPanelEnMovil();
  grupo.zoomToShowLayer(m, () => {
    mapa.setView(m.getLatLng(), Math.max(mapa.getZoom(), 16));
    m.openPopup();
  });
}

// ---------- Formulario de tienda ----------
const dlg = $('#dlg-tienda');
const form = $('#form-tienda');
const filas = $('#filas-productos');
let editandoId = null;

function agregarFila(nombre = '', costo = '', embalaje = '') {
  const ultima = filas.lastElementChild;
  if (!nombre && ultima && !ultima.querySelector('.in-nombre').value.trim()) return ultima; // ya hay una vacía
  const fila = document.createElement('div');
  fila.className = 'fila-producto';
  fila.innerHTML = `
    <div class="celda-producto">
      <input class="in-nombre" list="lista-productos" placeholder="Producto" autocomplete="off" value="${esc(nombre)}" />
      <span class="nuevo" hidden>nuevo</span>
    </div>
    <label class="campo-fila"><span class="solo-movil">Costo <span class="opcional">(opcional)</span></span>
      <input class="in-costo" inputmode="decimal" placeholder="$" autocomplete="off" value="${esc(costo)}" /></label>
    <label class="campo-fila"><span class="solo-movil">Unid. por embalaje</span>
      <input class="in-embalaje" placeholder="Ej: 20-30" maxlength="40" autocomplete="off" value="${esc(embalaje)}" /></label>
    <button type="button" class="btn-quitar" aria-label="Quitar producto">✕</button>`;
  filas.append(fila);
  return fila;
}

// Direcciones del formulario (hasta 3), cada una con su "Local" opcional.
const filasDir = $('#filas-direcciones');
const MAX_DIRECCIONES = 3;

function actualizarBotonDir() {
  $('#btn-dir').hidden = filasDir.children.length >= MAX_DIRECCIONES;
}

function agregarDireccion(d = {}) {
  if (filasDir.children.length >= MAX_DIRECCIONES) return null;
  const fila = document.createElement('div');
  fila.className = 'fila-direccion';
  if (d.id) fila.dataset.id = d.id;
  fila.innerHTML = `
    <input class="in-dir" autocomplete="off" placeholder="Calle, número, comuna/ciudad" value="${esc(d.direccion ?? '')}" />
    <input class="in-local" autocomplete="off" placeholder="Ej: 214" value="${esc(d.local ?? '')}" />
    <label class="en-mapa" title="Mostrar esta dirección en el mapa"><input type="checkbox" class="in-mapa"${d.enMapa === false ? '' : ' checked'} /></label>
    <button type="button" class="btn-quitar" aria-label="Quitar dirección">✕</button>`;
  filasDir.append(fila);
  actualizarBotonDir();
  return fila;
}

filasDir.addEventListener('click', (e) => {
  if (!e.target.classList.contains('btn-quitar')) return;
  e.target.closest('.fila-direccion').remove();
  if (!filasDir.children.length) agregarDireccion();
  actualizarBotonDir();
});

$('#btn-dir').addEventListener('click', () => agregarDireccion()?.querySelector('.in-dir').focus());

// Teléfonos del formulario (hasta 5), cada uno con nombre de contacto opcional.
const filasTel = $('#filas-telefonos');
const MAX_TELEFONOS = 5;

function agregarTelefono(c = { telefono: '', nombre: '' }) {
  if (filasTel.children.length >= MAX_TELEFONOS) return null;
  const fila = document.createElement('div');
  fila.className = 'fila-tel';
  fila.innerHTML = `
    <input class="in-contacto" autocomplete="off" placeholder="Nombre (opcional)" aria-label="Nombre del contacto" value="${esc(c.nombre)}" />
    <input class="in-tel" type="tel" inputmode="tel" autocomplete="off" placeholder="+56 9 1234 5678" aria-label="Teléfono" value="${esc(c.telefono)}" />
    <button type="button" class="btn-quitar" aria-label="Quitar teléfono">✕</button>`;
  filasTel.append(fila);
  $('#btn-tel').hidden = filasTel.children.length >= MAX_TELEFONOS;
  return fila;
}

filasTel.addEventListener('click', (e) => {
  if (!e.target.classList.contains('btn-quitar')) return;
  e.target.closest('.fila-tel').remove();
  if (!filasTel.children.length) agregarTelefono();
  $('#btn-tel').hidden = filasTel.children.length >= MAX_TELEFONOS;
});

$('#btn-tel').addEventListener('click', () => agregarTelefono()?.querySelector('.in-contacto').focus());

// Links del formulario (hasta 5).
const filasLinks = $('#filas-links');
const MAX_LINKS = 5;

function agregarLink(url = '') {
  if (filasLinks.children.length >= MAX_LINKS) return null;
  const fila = document.createElement('div');
  fila.className = 'fila-link';
  fila.innerHTML = `
    <input class="in-link" type="url" inputmode="url" autocomplete="off" placeholder="instagram.com/tienda" value="${esc(url)}" />
    <button type="button" class="btn-quitar" aria-label="Quitar link">✕</button>`;
  filasLinks.append(fila);
  $('#btn-link').hidden = filasLinks.children.length >= MAX_LINKS;
  return fila;
}

filasLinks.addEventListener('click', (e) => {
  if (!e.target.classList.contains('btn-quitar')) return;
  e.target.closest('.fila-link').remove();
  $('#btn-link').hidden = filasLinks.children.length >= MAX_LINKS;
});

$('#btn-link').addEventListener('click', () => agregarLink()?.querySelector('.in-link').focus());

// Marca "nuevo" los productos que todavía no están en la tabla.
filas.addEventListener('input', (e) => {
  if (!e.target.classList.contains('in-nombre')) return;
  const v = e.target.value.trim();
  e.target.nextElementSibling.hidden = !v || db.existeProducto(v);
});

filas.addEventListener('click', (e) => {
  if (!e.target.classList.contains('btn-quitar')) return;
  e.target.closest('.fila-producto').remove();
  if (!filas.children.length) agregarFila();
});

$('#btn-fila').addEventListener('click', () => agregarFila().querySelector('.in-nombre').focus());

// Enter pasa al campo siguiente; en el costo, abre la fila del próximo producto.
form.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
  e.preventDefault();
  if (e.target.classList.contains('in-costo')) {
    agregarFila().querySelector('.in-nombre').focus();
    return;
  }
  const campos = [...form.querySelectorAll('input')];
  campos[campos.indexOf(e.target) + 1]?.focus();
});

function abrirFormulario(tienda = null) {
  editandoId = tienda?.id ?? null;
  form.reset();
  $('#form-error').hidden = true;
  $('#dlg-titulo').textContent = tienda ? 'Editar tienda' : 'Nueva tienda';
  filas.innerHTML = '';
  filasDir.innerHTML = '';
  filasLinks.innerHTML = '';
  filasTel.innerHTML = '';
  $('#btn-link').hidden = false;
  if (tienda) {
    form.nombre.value = tienda.nombre;
    tienda.contactos.forEach((c) => agregarTelefono(c));
    tienda.links.forEach((u) => agregarLink(u));
    form.tags.value = tienda.tags.join(', ');
    db.direccionesDe(tienda.id).forEach((d) => agregarDireccion(d));
  }
  if (!filasTel.children.length) agregarTelefono();
  if (!filasDir.children.length) agregarDireccion();
  if (tienda) {
    for (const v of db.productosDeTienda(tienda.id)) {
      agregarFila(v.producto.nombre, v.costo == null ? '' : fmtNumero.format(v.costo), v.embalaje);
    }
  }
  agregarFila();
  dlg.showModal();
  (tienda ? filas.lastElementChild.querySelector('.in-nombre') : form.nombre).focus();
}

function errorFormulario(texto) {
  const p = $('#form-error');
  p.textContent = texto;
  p.hidden = false;
}

$('#btn-nueva').addEventListener('click', () => abrirFormulario());
$('#btn-cerrar').addEventListener('click', () => dlg.close());

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#form-error').hidden = true;

  const nombre = form.nombre.value.trim();
  if (!nombre) return errorFormulario('Falta el nombre de la tienda.'), form.nombre.focus();

  const contactos = [];
  for (const fila of filasTel.children) {
    const telefono = fila.querySelector('.in-tel').value.trim();
    const contacto = fila.querySelector('.in-contacto').value.trim();
    if (!telefono) {
      if (!contacto) continue;
      fila.querySelector('.in-tel').focus();
      return errorFormulario(`Falta el teléfono de ${contacto}.`);
    }
    if (!enlaceWhatsApp(telefono)) {
      fila.querySelector('.in-tel').focus();
      return errorFormulario(`El teléfono "${telefono}" parece incompleto. Escríbelo con código de país, ej: +56 9 1234 5678.`);
    }
    contactos.push({ telefono, nombre: contacto });
  }

  const links = [];
  for (const entrada of filasLinks.querySelectorAll('.in-link')) {
    if (!entrada.value.trim()) continue;
    const url = normalizarLink(entrada.value);
    if (!url) {
      entrada.focus();
      return errorFormulario(`"${entrada.value.trim()}" no parece un link. Ej: instagram.com/tienda o www.tienda.cl`);
    }
    if (!links.includes(url)) links.push(url);
  }

  const direcciones = [...filasDir.children]
    .map((fila) => ({
      id: fila.dataset.id ? Number(fila.dataset.id) : undefined,
      direccion: fila.querySelector('.in-dir').value.trim(),
      local: fila.querySelector('.in-local').value.trim(),
      enMapa: fila.querySelector('.in-mapa').checked,
    }))
    .filter((d) => d.direccion);
  if (!direcciones.length) return errorFormulario('Falta la dirección.'), filasDir.querySelector('.in-dir').focus();

  const tags = [...new Set(form.tags.value.split(',').map((t) => t.trim().toLowerCase()).filter(Boolean))];

  const productos = [];
  for (const fila of filas.children) {
    const nombreProd = fila.querySelector('.in-nombre').value.trim();
    const textoCosto = fila.querySelector('.in-costo').value;
    if (!nombreProd) continue;
    const costo = leerCosto(textoCosto);
    if (Number.isNaN(costo)) {
      fila.querySelector('.in-costo').focus();
      return errorFormulario(`El costo de "${nombreProd}" no es un número.`);
    }
    const embalaje = fila.querySelector('.in-embalaje').value.trim().replace(/\s+/g, ' ');
    productos.push({ nombre: nombreProd, costo, embalaje });
  }

  // Ubicación de cada dirección: si no cambió al editar, se deja donde está.
  const btn = $('#btn-guardar');
  let buscadas = 0;
  for (const d of direcciones) {
    const previa = d.id ? db.direccion(d.id) : null;
    if (previa && previa.direccion === d.direccion) {
      Object.assign(d, { lat: previa.lat, lng: previa.lng });
      continue;
    }
    // El buscador de OpenStreetMap pide no más de una búsqueda por segundo.
    if (buscadas++) await new Promise((r) => setTimeout(r, 1100));
    btn.disabled = true;
    btn.textContent = 'Buscando la dirección…';
    let punto = null;
    try {
      punto = await geocodificar(d.direccion);
    } catch (err) {
      console.warn(err);
    } finally {
      btn.disabled = false;
      btn.textContent = 'Guardar y ubicar';
    }
    if (!punto) {
      if (dlg.open) dlg.close();
      punto = await pedirPuntoEnMapa(`No encontré "${d.direccion}". Toca el mapa donde está.`);
      if (!punto) {
        dlg.showModal(); // se canceló: vuelve al formulario con todo lo escrito
        return;
      }
    }
    Object.assign(d, punto);
  }

  btn.disabled = true;
  btn.textContent = 'Guardando…';
  let tienda;
  try {
    tienda = await db.guardarTienda({ id: editandoId, nombre, contactos, links, tags, direcciones, productos });
  } catch (err) {
    if (!dlg.open) dlg.showModal();
    return errorFormulario(`No se pudo guardar: ${err.message}. Revisa tu conexión y vuelve a intentar.`);
  } finally {
    btn.disabled = false;
    btn.textContent = 'Guardar y ubicar';
  }
  if (dlg.open) dlg.close();
  render();
  mostrarTienda(tienda.id);
});

// ---------- Acciones del popup y de la lista ----------
// Leaflet frena los clics dentro del popup, así que los botones se conectan al abrirlo.
mapa.on('popupopen', (e) => {
  e.popup
    .getElement()
    .querySelectorAll('button[data-accion]')
    .forEach((btn) => btn.addEventListener('click', () => accionPopup(btn)));
});

async function accionPopup(btn) {
  const tienda = db.tienda(Number(btn.dataset.id));
  if (!tienda) return;
  mapa.closePopup();
  if (btn.dataset.accion === 'tarea') {
    nuevaTareaPara(tienda.id);
  } else if (btn.dataset.accion === 'orden') {
    abrirOrden({ tiendaId: tienda.id });
  } else if (btn.dataset.accion === 'editar') {
    abrirFormulario(tienda);
  } else if (btn.dataset.accion === 'mover') {
    const dirId = Number(btn.dataset.dir);
    const punto = await pedirPuntoEnMapa(`Toca el lugar correcto de "${tienda.nombre}" (${db.direccion(dirId)?.direccion ?? ''}).`);
    if (punto) {
      try {
        await db.moverDireccion(dirId, punto.lat, punto.lng);
      } catch (err) {
        return alert(`No se pudo mover el pin: ${err.message}`);
      }
      render();
      mostrarTienda(tienda.id, dirId);
    }
  } else if (btn.dataset.accion === 'borrar') {
    const nOrdenes = db.ordenes().filter((o) => o.tiendaId === tienda.id).length;
    const conOrdenes = nOrdenes ? ` También se borran sus ${plural(nOrdenes, 'orden', 'órdenes')} de compra.` : '';
    if (confirm(`¿Borrar "${tienda.nombre}" y su lista de productos? Los productos siguen en la tabla.${conOrdenes}`)) {
      try {
        await db.borrarTienda(tienda.id);
      } catch (err) {
        return alert(`No se pudo borrar: ${err.message}`);
      }
      render();
    }
  }
}

$('#lista-tiendas').addEventListener('click', (e) => {
  if (e.target.closest('a')) return; // el enlace de WhatsApp se abre solo
  const li = e.target.closest('li[data-id]');
  if (li) mostrarTienda(Number(li.dataset.id));
});

// ---------- Buscador de tiendas ----------
$('#f-tienda').addEventListener('input', render);
$('#f-tienda').addEventListener('change', () => {
  render();
  encuadrar(tiendasFiltradas());
});

// Tabla de productos: ✏️ cambia el nombre, 🗑️ lo borra y tocar la fila
// filtra el mapa por ese producto.
function editarNombre(tr, id) {
  const p = db.productos().find((x) => x.id === id);
  tr.classList.add('editando');
  tr.querySelector('.col-nombre').innerHTML = `<input class="in-renombrar" value="${esc(p.nombre)}" aria-label="Nuevo nombre" />`;
  tr.querySelector('.acciones-prod').innerHTML = `
    <button type="button" class="btn-mini" data-accion="guardar-nombre" aria-label="Guardar nombre">✅</button>
    <button type="button" class="btn-mini" data-accion="cancelar-nombre" aria-label="Cancelar">✖️</button>`;
  const entrada = tr.querySelector('.in-renombrar');
  entrada.focus();
  entrada.select();
  entrada.addEventListener('keydown', (ev) => {
    if (ev.key === 'Enter') {
      ev.preventDefault();
      guardarNombre(tr, id);
    } else if (ev.key === 'Escape') {
      render();
    }
  });
}

async function guardarNombre(tr, id) {
  const nombre = tr.querySelector('.in-renombrar').value.trim();
  if (!nombre) return alert('El nombre no puede quedar vacío.');
  try {
    await db.renombrarProducto(id, nombre);
    render();
  } catch (err) {
    alert(`No se pudo cambiar el nombre: ${err.message}.`);
  }
}

$('#tabla-productos').addEventListener('click', async (e) => {
  if (clickEnFoto(e)) return;
  const tr = e.target.closest('tr[data-id]');
  if (!tr) return;
  const id = Number(tr.dataset.id);
  const accion = e.target.closest('button[data-accion]')?.dataset.accion;
  if (accion === 'renombrar') return editarNombre(tr, id);
  if (accion === 'guardar-nombre') return guardarNombre(tr, id);
  if (accion === 'cancelar-nombre') return render();
  if (accion === 'borrar-prod') {
    if (!confirm(`¿Borrar el producto "${tr.dataset.nombre}"?`)) return;
    try {
      await db.borrarProducto(id);
      render();
    } catch (err) {
      alert(`No se pudo borrar: ${err.message}.`);
    }
    return;
  }
  if (tr.classList.contains('editando')) return;
  $('#f-tienda').value = tr.dataset.nombre;
  cambiarPestana('tiendas');
  render();
  encuadrar(tiendasFiltradas());
});

// ---------- Tareas ----------
let pestanaActiva = 'tiendas';
let vistaTareas = 'hoy'; // 'hoy' | 'fecha' | 'todas'
let editandoTareaId = null;
const formTarea = $('#form-tarea');

const fechaVista = () => (vistaTareas === 'hoy' ? hoy() : $('#t-ver-fecha').value || hoy());
const porNombre = (a, b) => a.nombre.localeCompare(b.nombre, 'es');

// Las tareas que se ven ahora. En "Hoy" también salen las pendientes de días anteriores.
// Las hechas solo se ven si son de hoy en adelante; las de días pasados se esconden.
function tareasVisibles() {
  const todas = db.tareas().filter((t) => !t.hecha || t.fecha >= hoy());
  if (vistaTareas === 'todas') {
    return [...todas].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.hecha - b.hecha || a.id - b.id);
  }
  const f = fechaVista();
  const atrasadas = vistaTareas === 'hoy' ? todas.filter((t) => !t.hecha && t.fecha < f) : [];
  return [
    ...atrasadas.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id - b.id),
    ...todas.filter((t) => t.fecha === f).sort((a, b) => a.hecha - b.hecha || a.id - b.id),
  ];
}

// En el mapa solo quedan los proveedores con tareas pendientes (las hechas no).
function tiendasDeTareas() {
  const ids = new Set(tareasVisibles().filter((t) => !t.hecha).map((t) => t.tiendaId).filter(Boolean));
  return db.tiendas().filter((t) => ids.has(t.id)).sort(porNombre);
}

function htmlTarea(t) {
  const tienda = t.tiendaId ? db.tienda(t.tiendaId) : null;
  const conFecha = vistaTareas !== 'todas' && t.fecha !== fechaVista();
  const orden = db.ordenDeTarea(t.id);
  const meta = [
    conFecha ? `<span>📅 ${esc(nombreDia(t.fecha))}</span>` : '',
    tienda ? `<button type="button" class="t-tienda" data-tienda="${tienda.id}">📍 ${esc(tienda.nombre)}</button>` : '',
    orden
      ? `<button type="button" class="t-orden" data-accion="orden">🧾 ${htmlEstado(orden.estado)} ${esc(textoTotal(orden.id))}</button>`
      : tienda
        ? `<button type="button" class="t-orden nueva" data-accion="orden">🧾 + Orden de compra</button>`
        : '',
  ].join('');
  return `<li class="tarea${t.hecha ? ' hecha' : ''}" data-id="${t.id}">
    <input type="checkbox" class="t-check" ${t.hecha ? 'checked' : ''} aria-label="Marcar como hecha" />
    <div>
      <div class="t-texto">${esc(t.texto)}</div>
      ${meta ? `<div class="t-meta">${meta}</div>` : ''}
    </div>
    <div class="t-botones">
      <button type="button" class="btn-mini" data-accion="editar-tarea" aria-label="Editar tarea">✏️</button>
      <button type="button" class="btn-mini" data-accion="borrar-tarea" aria-label="Borrar tarea">🗑️</button>
    </div>
  </li>`;
}

function renderTareas() {
  const sel = $('#t-tienda');
  const actual = sel.value;
  sel.innerHTML =
    '<option value="">Sin proveedor</option>' +
    [...db.tiendas()].sort(porNombre).map((t) => `<option value="${t.id}">${esc(t.nombre)}</option>`).join('');
  sel.value = db.tienda(Number(actual)) ? actual : '';

  // En la pestaña, cuántas quedan pendientes para hoy (o atrasadas).
  const pendientes = db.tareas().filter((t) => !t.hecha && t.fecha <= hoy()).length;
  $('#tareas-hoy').hidden = !pendientes;
  $('#tareas-hoy').textContent = pendientes;

  const lista = tareasVisibles();
  const f = fechaVista();
  const hayAtrasadas = lista.some((t) => t.fecha < f && vistaTareas === 'hoy');
  let html = '';
  let grupoActual = null;
  for (const t of lista) {
    let grupo = null;
    if (vistaTareas === 'todas') grupo = nombreDia(t.fecha);
    else if (t.fecha < f) grupo = 'Pendientes de días anteriores';
    else if (hayAtrasadas) grupo = nombreDia(f);
    if (grupo && grupo !== grupoActual) {
      html += `<li class="t-grupo${t.fecha < hoy() && !t.hecha && vistaTareas === 'hoy' ? ' atrasadas' : ''}">${esc(grupo)}</li>`;
    }
    grupoActual = grupo;
    html += htmlTarea(t);
  }
  const cuando = vistaTareas === 'todas' ? '' : ['Hoy', 'Mañana', 'Ayer'].includes(nombreDia(f)) ? ` para ${nombreDia(f).toLowerCase()}` : ' para esa fecha';
  $('#lista-tareas').innerHTML = html || `<li class="vacio">No hay tareas${cuando}.</li>`;
}

function limpiarFormTarea() {
  editandoTareaId = null;
  formTarea.reset();
  $('#t-fecha').value = hoy();
  $('#t-tienda').value = '';
  $('#t-tienda').disabled = false;
  $('#t-tienda').title = '';
  $('#btn-guardar-tarea').textContent = 'Agregar tarea';
  $('#btn-cancelar-tarea').hidden = true;
  $('#t-error').hidden = true;
  formTarea.classList.remove('editando');
}

function avisoTarea(texto) {
  const p = $('#msg-tarea');
  p.textContent = texto;
  p.hidden = false;
  clearTimeout(avisoTarea.reloj);
  avisoTarea.reloj = setTimeout(() => (p.hidden = true), 5000);
}

// Desde el pin de un proveedor: nueva tarea con ese proveedor ya elegido.
function nuevaTareaPara(tiendaId) {
  cambiarPestana('tareas');
  alternarPanel(false);
  limpiarFormTarea();
  $('#t-tienda').value = tiendaId;
  $('#t-texto').focus();
}

formTarea.addEventListener('submit', async (e) => {
  e.preventDefault();
  const texto = $('#t-texto').value.trim();
  const fecha = $('#t-fecha').value || hoy();
  const tiendaId = $('#t-tienda').value ? Number($('#t-tienda').value) : null;
  const error = $('#t-error');
  error.hidden = true;
  if (!texto) {
    error.textContent = 'Escribe la tarea.';
    error.hidden = false;
    return $('#t-texto').focus();
  }
  const btn = $('#btn-guardar-tarea');
  btn.disabled = true;
  const eraEdicion = Boolean(editandoTareaId);
  let tarea;
  try {
    tarea = eraEdicion
      ? await db.actualizarTarea(editandoTareaId, { texto, fecha, tiendaId })
      : await db.crearTarea({ texto, fecha, tiendaId });
  } catch (err) {
    error.textContent = `No se pudo guardar: ${err.message}. Revisa tu conexión y vuelve a intentar.`;
    error.hidden = false;
    return;
  } finally {
    btn.disabled = false;
  }
  limpiarFormTarea();
  render();
  const seVe = tareasVisibles().some((t) => t.id === tarea.id);
  avisoTarea(
    `✓ Tarea ${eraEdicion ? 'guardada' : 'agregada'}` +
      (seVe ? '.' : ` para ${nombreDia(fecha).toLowerCase()}: elige "${vistaTareas === 'todas' ? 'Todas' : 'Otra fecha'}" para verla.`),
  );
  if (tiendaId) encuadrar(tiendasDeTareas());
});

$('#btn-cancelar-tarea').addEventListener('click', limpiarFormTarea);

$('#lista-tareas').addEventListener('click', async (e) => {
  const li = e.target.closest('li.tarea');
  if (!li) return;
  const id = Number(li.dataset.id);
  const tarea = db.tareas().find((t) => t.id === id);

  if (e.target.classList.contains('t-check')) {
    try {
      await db.actualizarTarea(id, { hecha: e.target.checked });
    } catch (err) {
      alert(`No se pudo guardar: ${err.message}`);
    }
    return render();
  }

  const botonTienda = e.target.closest('.t-tienda');
  if (botonTienda) return mostrarTienda(Number(botonTienda.dataset.tienda));

  const accion = e.target.closest('button[data-accion]')?.dataset.accion;
  if (accion === 'orden') {
    abrirOrden({ tareaId: id });
  } else if (accion === 'editar-tarea') {
    editandoTareaId = id;
    $('#t-texto').value = tarea.texto;
    $('#t-fecha').value = tarea.fecha;
    $('#t-tienda').value = tarea.tiendaId ?? '';
    // Con orden de compra, el proveedor de la tarea es el de la orden y no se cambia.
    $('#t-tienda').disabled = Boolean(db.ordenDeTarea(id));
    $('#t-tienda').title = $('#t-tienda').disabled ? 'Esta tarea tiene una orden de compra de este proveedor' : '';
    $('#btn-guardar-tarea').textContent = 'Guardar cambios';
    $('#btn-cancelar-tarea').hidden = false;
    formTarea.classList.add('editando');
    formTarea.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    $('#t-texto').focus();
  } else if (accion === 'borrar-tarea') {
    const conOrden = db.ordenDeTarea(id) ? ' y su orden de compra' : '';
    if (!confirm(`¿Borrar la tarea "${tarea.texto}"${conOrden}?`)) return;
    try {
      await db.borrarTarea(id);
    } catch (err) {
      return alert(`No se pudo borrar: ${err.message}`);
    }
    if (editandoTareaId === id) limpiarFormTarea();
    render();
  }
});

document.querySelectorAll('.vista-tareas button').forEach((b) =>
  b.addEventListener('click', () => {
    vistaTareas = b.dataset.vista;
    document.querySelectorAll('.vista-tareas button').forEach((x) => x.classList.toggle('activa', x === b));
    const verFecha = $('#t-ver-fecha');
    verFecha.hidden = vistaTareas !== 'fecha';
    if (vistaTareas === 'fecha' && !verFecha.value) verFecha.value = sumarDias(hoy(), 1);
    render();
    encuadrar(tiendasDeTareas());
  }),
);
$('#t-ver-fecha').addEventListener('change', () => {
  render();
  encuadrar(tiendasDeTareas());
});

limpiarFormTarea();

// ---------- Fotos de productos ----------
// Miniatura del producto, o un botón 📷 para agregarla. data-foto = id del producto.
function htmlFoto(productoId, tam = 'chica', editable = true) {
  const url = db.urlImagen(productoId);
  const datos = `data-foto="${productoId}" data-tam="${tam}" data-editable="${editable ? 1 : 0}"`;
  if (url) return `<img class="foto foto-${tam}" ${datos} src="${esc(url)}" alt="" loading="lazy" />`;
  return editable
    ? `<button type="button" class="foto foto-${tam} sin-foto" ${datos} aria-label="Agregar foto">📷</button>`
    : `<span class="foto foto-${tam} sin-foto" ${datos} aria-hidden="true">📦</span>`;
}

// Cambia en pantalla todas las miniaturas de ese producto (sin redibujar los formularios abiertos).
function refrescarFotos(productoId) {
  document.querySelectorAll(`[data-foto="${productoId}"]`).forEach((el) => {
    el.outerHTML = htmlFoto(productoId, el.dataset.tam, el.dataset.editable !== '0');
  });
  if ($('#dlg-foto').open && fotoAbierta === productoId) verFoto(productoId, fotoEditable);
}

// La foto del celular se achica antes de subirla (más rápida y liviana).
function achicarImagen(archivo, max = 1200) {
  return new Promise((ok, mal) => {
    const url = URL.createObjectURL(archivo);
    const img = new Image();
    img.onload = () => {
      const k = Math.min(1, max / Math.max(img.naturalWidth, img.naturalHeight));
      const lienzo = document.createElement('canvas');
      lienzo.width = Math.round(img.naturalWidth * k);
      lienzo.height = Math.round(img.naturalHeight * k);
      const ctx = lienzo.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, lienzo.width, lienzo.height);
      ctx.drawImage(img, 0, 0, lienzo.width, lienzo.height);
      URL.revokeObjectURL(url);
      lienzo.toBlob((b) => (b ? ok(b) : mal(new Error('no se pudo leer la imagen'))), 'image/jpeg', 0.85);
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      mal(new Error('ese archivo no es una imagen que se pueda abrir'));
    };
    img.src = url;
  });
}

const inFoto = document.createElement('input');
inFoto.type = 'file';
inFoto.accept = 'image/*';
inFoto.hidden = true;
let fotoPara = null;

function elegirFoto(productoId) {
  fotoPara = productoId;
  inFoto.value = '';
  // Con un formulario abierto, el resto de la página no responde: el selector va dentro del formulario.
  ([...document.querySelectorAll('dialog[open]')].at(-1) ?? document.body).append(inFoto);
  inFoto.click();
}

inFoto.addEventListener('change', async () => {
  const archivo = inFoto.files[0];
  const id = fotoPara;
  if (!archivo || !id) return;
  document.querySelectorAll(`[data-foto="${id}"]`).forEach((el) => el.classList.add('subiendo'));
  $('#foto-estado').textContent = 'Subiendo foto…';
  try {
    await db.subirImagen(id, await achicarImagen(archivo));
  } catch (err) {
    alert(`No se pudo subir la foto: ${err.message}.`);
  } finally {
    $('#foto-estado').textContent = '';
    refrescarFotos(id);
  }
});

// Foto grande, con opciones para cambiarla o quitarla.
let fotoAbierta = null;
let fotoEditable = true;
function verFoto(productoId, editable = true) {
  const p = db.productos().find((x) => x.id === productoId);
  fotoAbierta = productoId;
  fotoEditable = editable;
  const url = db.urlImagen(productoId);
  $('#foto-grande').src = url ?? '';
  $('#foto-grande').hidden = !url;
  $('#foto-nombre').textContent = p?.nombre ?? '';
  $('#btn-cambiar-foto').hidden = !editable;
  $('#btn-cambiar-foto').textContent = url ? 'Cambiar foto' : 'Agregar foto';
  $('#btn-quitar-foto').hidden = !editable || !url;
  if (!$('#dlg-foto').open) $('#dlg-foto').showModal();
}

$('#btn-cerrar-foto').addEventListener('click', () => $('#dlg-foto').close());
$('#btn-cambiar-foto').addEventListener('click', () => elegirFoto(fotoAbierta));
$('#btn-quitar-foto').addEventListener('click', async () => {
  if (!confirm('¿Quitar la foto de este producto?')) return;
  try {
    await db.quitarImagen(fotoAbierta);
  } catch (err) {
    return alert(`No se pudo quitar: ${err.message}.`);
  }
  $('#dlg-foto').close();
  refrescarFotos(fotoAbierta);
});
$('#dlg-foto').addEventListener('click', (e) => {
  if (e.target === $('#dlg-foto')) $('#dlg-foto').close(); // tocar fuera de la foto la cierra
});

// Tocar una miniatura: sin foto pide una; con foto la muestra grande.
function clickEnFoto(e) {
  const el = e.target.closest('[data-foto]');
  if (!el) return false;
  e.preventDefault();
  e.stopPropagation();
  const id = Number(el.dataset.foto);
  if (el.dataset.editable === '0') {
    if (db.urlImagen(id)) verFoto(id, false);
  } else if (el.classList.contains('sin-foto')) {
    elegirFoto(id);
  } else {
    verFoto(id, true);
  }
  return true;
}

// ---------- Órdenes de compra ----------
// Cada orden va anexada a una tarea (que le da la fecha) y es de un solo proveedor.
const ESTADOS = { abierta: 'Abierta', pagada: 'Pagada', retirada: 'Retirada' };
const dlgOrden = $('#dlg-orden');
const formOrden = $('#form-orden');
let ordenAbierta = null; // { ordenId, tareaId, tiendaId, estadoAntes }
let filtroOrdenes = ''; // '' = todas, o un estado

const tareaDeOrden = (orden) => db.tareas().find((t) => t.id === orden.tareaId);
const htmlEstado = (estado) => `<span class="estado estado-${estado}">${ESTADOS[estado]}</span>`;
const plural = (n, uno, varios) => `${fmtNumero.format(n)} ${n === 1 ? uno : varios}`;

function textoTotal(ordenId) {
  const t = db.totalOrden(ordenId);
  if (!t.productos) return 'sin productos';
  return fmtCosto(t.total) + (t.sinPrecio ? ' + sin costo' : '');
}

// Las órdenes de la pestaña, por fecha; las retiradas al final.
// Las órdenes creadas entre las fechas elegidas (sin fechas: todas).
function ordenesEnFechas() {
  const desde = $('#o-desde').value;
  const hasta = $('#o-hasta').value;
  return db.ordenes().filter((o) => {
    const d = dia(o.creada);
    return (!desde || d >= desde) && (!hasta || d <= hasta);
  });
}

// Suma plata, unidades y productos sin costo de varias órdenes.
function sumarOrdenes(ordenes) {
  return ordenes.reduce(
    (a, o) => {
      const t = db.totalOrden(o.id);
      a.total += t.total;
      a.unidades += t.unidades;
      a.sinPrecio += t.sinPrecio;
      a.n++;
      return a;
    },
    { total: 0, unidades: 0, sinPrecio: 0, n: 0 },
  );
}

function ordenesVisibles() {
  return ordenesEnFechas()
    .filter((o) => !filtroOrdenes || o.estado === filtroOrdenes)
    .map((o) => ({ ...o, fecha: tareaDeOrden(o)?.fecha ?? '' }))
    .sort((a, b) => (a.estado === 'retirada') - (b.estado === 'retirada') || a.fecha.localeCompare(b.fecha) || a.id - b.id);
}

// En el mapa: los proveedores de las órdenes que faltan por retirar (o las retiradas, si se filtran).
function tiendasDeOrdenes() {
  const ids = new Set(
    ordenesVisibles()
      .filter((o) => o.estado !== 'retirada' || filtroOrdenes === 'retirada')
      .map((o) => o.tiendaId),
  );
  return db.tiendas().filter((t) => ids.has(t.id)).sort(porNombre);
}

function renderOrdenes() {
  const sel = $('#o-nueva-tienda');
  const actual = sel.value;
  sel.innerHTML =
    '<option value="">Elige un proveedor…</option>' +
    [...db.tiendas()].sort(porNombre).map((t) => `<option value="${t.id}">${esc(t.nombre)}</option>`).join('');
  sel.value = db.tienda(Number(actual)) ? actual : '';

  const porRetirar = db.ordenes().filter((o) => o.estado !== 'retirada').length;
  $('#ordenes-pendientes').hidden = !porRetirar;
  $('#ordenes-pendientes').textContent = porRetirar;

  const lista = ordenesVisibles();
  const enFechas = ordenesEnFechas();
  const hayFechas = Boolean($('#o-desde').value || $('#o-hasta').value);
  $('#o-quitar-fechas').hidden = !hayFechas;

  // Totales: lo que se está viendo, y abajo cuánto hay en cada estado (en esas fechas).
  const tot = sumarOrdenes(lista);
  $('#o-totales-lista').innerHTML = db.ordenes().length
    ? `<div class="o-gran-total">
        <span>Total${filtroOrdenes ? ` ${ESTADOS[filtroOrdenes].toLowerCase()}s` : ''}</span>
        <b>${fmtCosto(tot.total)}</b>
      </div>
      <div class="o-sub-total">${plural(tot.n, 'orden', 'órdenes')} · ${plural(tot.unidades, 'unidad', 'unidades')}${
        tot.sinPrecio ? ` · ${plural(tot.sinPrecio, 'producto', 'productos')} sin costo (no suman)` : ''
      }</div>
      <div class="o-por-estado">${Object.keys(ESTADOS)
        .map((e) => {
          const s = sumarOrdenes(enFechas.filter((o) => o.estado === e));
          return `<div class="${filtroOrdenes && filtroOrdenes !== e ? 'apagado' : ''}">
            ${htmlEstado(e)}<b>${fmtCosto(s.total)}</b><small>${plural(s.n, 'orden', 'órdenes')}</small>
          </div>`;
        })
        .join('')}</div>`
    : '';
  $('#lista-ordenes').innerHTML = lista.length
    ? lista
        .map((o) => {
          const tienda = db.tienda(o.tiendaId);
          const t = db.totalOrden(o.id);
          return `<li class="orden estado-borde-${o.estado}" data-tarea="${o.tareaId}">
            <div class="o-cabeza"><b>${esc(tienda?.nombre ?? 'Proveedor borrado')}</b>${htmlEstado(o.estado)}</div>
            <div class="t-meta">
              <span>📅 ${o.fecha ? esc(nombreDia(o.fecha)) : '—'}</span>
              <span>🕓 creada ${esc(fmtFecha(o.creada))}</span>
              <span>${plural(t.productos, 'producto', 'productos')} · ${plural(t.unidades, 'unidad', 'unidades')}</span>
              <b class="o-monto">${esc(textoTotal(o.id))}</b>
            </div>
            <button type="button" class="t-orden o-mostrar" data-accion="ver">👁 Mostrar al proveedor</button>
          </li>`;
        })
        .join('')
    : db.ordenes().length
      ? `<li class="vacio">No hay órdenes${filtroOrdenes ? ` en estado ${ESTADOS[filtroOrdenes].toLowerCase()}` : ''}${hayFechas ? ' creadas en esas fechas' : ''}.</li>`
      : '<li class="vacio">No hay órdenes. Crea una eligiendo un proveedor arriba, desde una tarea con proveedor o desde el pin.</li>';
}

function htmlItemOrden(f) {
  return `<div class="o-item" data-producto="${f.productoId}">
    <div class="o-nombre">${htmlFoto(f.productoId)}<span>${esc(f.nombre)}${htmlEmbalaje(f.embalaje)}</span></div>
    <label>Costo <input class="in-precio" inputmode="decimal" autocomplete="off" placeholder="$" value="${f.precio == null ? '' : fmtNumero.format(f.precio)}" /></label>
    <label>Cantidad <input class="in-cant" type="number" inputmode="decimal" min="0" step="any" placeholder="0" value="${f.cantidad ?? ''}" /></label>
    <div class="o-sub"></div>
  </div>`;
}

// Abre la orden de una tarea, o una nueva (desde una tarea con proveedor o desde un proveedor).
function abrirOrden({ tareaId = null, tiendaId = null }) {
  const tarea = tareaId ? db.tareas().find((t) => t.id === tareaId) : null;
  const orden = tarea ? db.ordenDeTarea(tarea.id) : null;
  const idTienda = orden?.tiendaId ?? tarea?.tiendaId ?? tiendaId;
  const tienda = db.tienda(idTienda);
  if (!tienda) return alert('La orden de compra necesita un proveedor: edita la tarea y elige uno.');
  ordenAbierta = { ordenId: orden?.id ?? null, tareaId: tarea?.id ?? null, tiendaId: idTienda, estadoAntes: orden?.estado ?? null };

  $('#o-titulo').textContent = orden ? 'Orden de compra' : 'Nueva orden de compra';
  $('#o-proveedor').textContent = tienda.nombre;
  $('#o-tarea').textContent = tarea ? `Tarea: ${tarea.texto}` : 'Se agrega como tarea en la fecha que elijas.';
  $('#o-fecha').value = tarea?.fecha ?? hoy();
  formOrden.estado.value = orden?.estado ?? 'abierta';
  $('#o-error').hidden = true;
  $('#btn-borrar-orden').hidden = !orden;

  // Los productos del proveedor, más los de la orden que ya no estén en su lista.
  const items = orden ? db.itemsDeOrden(orden.id) : [];
  const filasOrden = db.productosDeTienda(idTienda).map((v) => {
    const it = items.find((i) => i.productoId === v.productoId);
    return { productoId: v.productoId, nombre: v.producto.nombre, precio: it ? it.precio : v.costo, cantidad: it?.cantidad, embalaje: v.embalaje };
  });
  for (const it of items) {
    if (!filasOrden.some((f) => f.productoId === it.productoId)) {
      filasOrden.push({ productoId: it.productoId, nombre: it.producto.nombre, precio: it.precio, cantidad: it.cantidad });
    }
  }
  $('#o-items').innerHTML = filasOrden.length
    ? filasOrden.map(htmlItemOrden).join('')
    : `<p class="vacio">${esc(tienda.nombre)} no tiene productos todavía. Agrégalos editando el proveedor.</p>`;
  actualizarTotalOrden();
  dlgOrden.showModal();
  dlgOrden.scrollTop = 0;
}

const leerCantidad = (fila) => {
  const v = fila.querySelector('.in-cant').value.trim();
  return v === '' ? 0 : Number(v);
};

function actualizarTotalOrden() {
  let total = 0, unidades = 0, productos = 0, sinPrecio = 0;
  for (const fila of $('#o-items').querySelectorAll('.o-item')) {
    const cant = leerCantidad(fila);
    const precio = leerCosto(fila.querySelector('.in-precio').value);
    const activa = Number.isFinite(cant) && cant > 0;
    fila.classList.toggle('con-cantidad', activa);
    let sub = '';
    if (activa) {
      productos++;
      unidades += cant;
      if (precio == null || Number.isNaN(precio)) {
        sinPrecio++;
        sub = 'sin costo';
      } else {
        total += precio * cant;
        sub = fmtCosto(precio * cant);
      }
    }
    fila.querySelector('.o-sub').textContent = sub;
  }
  $('#o-total').textContent = fmtCosto(total);
  $('#o-detalle').textContent = productos
    ? `${plural(productos, 'producto', 'productos')} · ${plural(unidades, 'unidad', 'unidades')}` +
      (sinPrecio ? ` · ${sinPrecio} sin costo (no suman)` : '')
    : 'Escribe la cantidad de cada producto que vas a comprar.';
}

$('#o-items').addEventListener('input', actualizarTotalOrden);
$('#o-items').addEventListener('click', clickEnFoto);
$('#btn-cerrar-orden').addEventListener('click', () => dlgOrden.close());

function errorOrden(texto, campo) {
  $('#o-error').textContent = texto;
  $('#o-error').hidden = false;
  campo?.focus();
}

formOrden.addEventListener('submit', async (e) => {
  e.preventDefault();
  $('#o-error').hidden = true;
  const fecha = $('#o-fecha').value || hoy();
  const estadoOrden = formOrden.estado.value;
  const items = [];
  for (const fila of $('#o-items').querySelectorAll('.o-item')) {
    const cant = leerCantidad(fila);
    if (!Number.isFinite(cant) || cant < 0) return errorOrden('Revisa la cantidad: tiene que ser un número.', fila.querySelector('.in-cant'));
    if (!cant) continue;
    const precio = leerCosto(fila.querySelector('.in-precio').value);
    if (Number.isNaN(precio)) return errorOrden('Revisa el costo: escríbelo como 12990 o 12.990.', fila.querySelector('.in-precio'));
    items.push({ productoId: Number(fila.dataset.producto), cantidad: cant, precio });
  }
  if (!items.length) return errorOrden('Escribe la cantidad de al menos un producto.', $('#o-items .in-cant'));

  const btn = $('#btn-guardar-orden');
  btn.disabled = true;
  try {
    const tienda = db.tienda(ordenAbierta.tiendaId);
    // La tarea le da la fecha a la orden: se crea si la orden es nueva y no venía de una tarea.
    if (!ordenAbierta.tareaId) {
      const tarea = await db.crearTarea({ texto: `Orden de compra: ${tienda.nombre}`, fecha, tiendaId: tienda.id });
      ordenAbierta.tareaId = tarea.id;
    }
    const tarea = db.tareas().find((t) => t.id === ordenAbierta.tareaId);
    const cambios = {};
    if (tarea.fecha !== fecha) cambios.fecha = fecha;
    // Retirada = tarea hecha. Si se vuelve atrás desde "Retirada", la tarea queda pendiente otra vez.
    if (estadoOrden === 'retirada' && !tarea.hecha) cambios.hecha = true;
    if (ordenAbierta.estadoAntes === 'retirada' && estadoOrden !== 'retirada' && tarea.hecha) cambios.hecha = false;
    if (Object.keys(cambios).length) await db.actualizarTarea(tarea.id, cambios);

    const orden = await db.guardarOrden({
      id: ordenAbierta.ordenId, tareaId: ordenAbierta.tareaId, tiendaId: ordenAbierta.tiendaId, estado: estadoOrden, items,
    });
    ordenAbierta.ordenId = orden.id;
  } catch (err) {
    render();
    return errorOrden(`No se pudo guardar: ${err.message}. Revisa tu conexión y vuelve a intentar.`);
  } finally {
    btn.disabled = false;
  }
  dlgOrden.close();
  render();
});

$('#btn-borrar-orden').addEventListener('click', async () => {
  if (!ordenAbierta?.ordenId) return;
  if (!confirm('¿Borrar esta orden de compra? La tarea sigue en la lista.')) return;
  try {
    await db.borrarOrden(ordenAbierta.ordenId);
  } catch (err) {
    return errorOrden(`No se pudo borrar: ${err.message}`);
  }
  dlgOrden.close();
  render();
});

$('#btn-nueva-orden').addEventListener('click', () => {
  const tiendaId = Number($('#o-nueva-tienda').value);
  if (!tiendaId) {
    $('#o-nueva-tienda').focus();
    return alert('Primero elige el proveedor de la orden.');
  }
  abrirOrden({ tiendaId });
});

$('#lista-ordenes').addEventListener('click', (e) => {
  const li = e.target.closest('li.orden');
  if (!li) return;
  if (e.target.closest('[data-accion="ver"]')) return verOrdenGuardada(Number(li.dataset.tarea));
  abrirOrden({ tareaId: Number(li.dataset.tarea) });
});

// Filtro por fecha de creación.
const alCambiarFechasOrden = () => {
  render();
  encuadrar(tiendasDeOrdenes());
};
$('#o-desde').addEventListener('change', alCambiarFechasOrden);
$('#o-hasta').addEventListener('change', alCambiarFechasOrden);
document.querySelectorAll('[data-rango-orden]').forEach((b) =>
  b.addEventListener('click', () => {
    const r = b.dataset.rangoOrden;
    $('#o-desde').value = !r ? '' : r === 'hoy' ? hoy() : r === 'mes' ? hoy().slice(0, 8) + '01' : haceDias(Number(r) - 1);
    $('#o-hasta').value = r ? hoy() : '';
    alCambiarFechasOrden();
  }),
);

document.querySelectorAll('.vista-ordenes button').forEach((b) =>
  b.addEventListener('click', () => {
    filtroOrdenes = b.dataset.estado;
    document.querySelectorAll('.vista-ordenes button').forEach((x) => x.classList.toggle('activa', x === b));
    render();
    encuadrar(tiendasDeOrdenes());
  }),
);

// ---------- Vista de la orden para mostrar al proveedor ----------
// datos: { tiendaId, fecha, estado, items: [{ productoId, cantidad, precio }] }
function verOrden(datos) {
  const tienda = db.tienda(datos.tiendaId);
  const nombreDe = (id) => db.productos().find((p) => p.id === id)?.nombre ?? '';
  const embalajeDe = (id) => db.productosDeTienda(datos.tiendaId).find((v) => v.productoId === id)?.embalaje ?? '';
  $('#vo-proveedor').textContent = tienda?.nombre ?? '';
  const f = aFechaLocal(datos.fecha);
  $('#vo-fecha').innerHTML = `${esc(f.toLocaleDateString('es', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }))} ${htmlEstado(datos.estado)}`;
  let total = 0, unidades = 0, sinPrecio = 0;
  $('#vo-items').innerHTML = datos.items
    .map((i) => {
      unidades += i.cantidad;
      if (i.precio == null) sinPrecio++;
      else total += i.precio * i.cantidad;
      const precio = i.precio == null ? '' : `${fmtCosto(i.precio)} c/u · <b>${fmtCosto(i.precio * i.cantidad)}</b>`;
      return `<li class="vo-item">
        ${htmlFoto(i.productoId, 'grande', false)}
        <div class="vo-info">
          <div class="vo-nombre">${esc(nombreDe(i.productoId))}</div>
          ${htmlEmbalaje(embalajeDe(i.productoId))}
          <div class="vo-cant"><span>Cantidad</span> ${fmtNumero.format(i.cantidad)}</div>
          ${precio ? `<div class="vo-precio">${precio}</div>` : ''}
        </div>
      </li>`;
    })
    .join('');
  $('#vo-unidades').innerHTML =
    `${plural(datos.items.length, 'producto', 'productos')} · ${plural(unidades, 'unidad', 'unidades')}` +
    (sinPrecio ? `<span class="vo-precio-nota"> · ${sinPrecio} sin costo</span>` : '');
  $('#vo-total').textContent = fmtCosto(total);
  $('#dlg-ver-orden').showModal();
  $('#dlg-ver-orden').scrollTop = 0;
  $('#btn-cerrar-ver').focus();
}

$('#btn-cerrar-ver').addEventListener('click', () => $('#dlg-ver-orden').close());
$('#vo-con-precios').addEventListener('change', (e) => $('#dlg-ver-orden').classList.toggle('sin-precios', !e.target.checked));
$('#vo-items').addEventListener('click', clickEnFoto);

function verOrdenGuardada(tareaId) {
  const orden = db.ordenDeTarea(tareaId);
  if (!orden) return;
  verOrden({
    tiendaId: orden.tiendaId,
    fecha: tareaDeOrden(orden)?.fecha ?? hoy(),
    estado: orden.estado,
    items: db.itemsDeOrden(orden.id).map(({ productoId, cantidad, precio }) => ({ productoId, cantidad, precio })),
  });
}

// Desde el formulario: con lo que está escrito, aunque todavía no se haya guardado.
$('#btn-ver-orden').addEventListener('click', () => {
  const items = [];
  for (const fila of $('#o-items').querySelectorAll('.o-item')) {
    const cantidad = leerCantidad(fila);
    if (!(cantidad > 0)) continue;
    const precio = leerCosto(fila.querySelector('.in-precio').value);
    items.push({ productoId: Number(fila.dataset.producto), cantidad, precio: Number.isNaN(precio) ? null : precio });
  }
  if (!items.length) return errorOrden('Escribe la cantidad de al menos un producto para mostrar la orden.', $('#o-items .in-cant'));
  verOrden({ tiendaId: ordenAbierta.tiendaId, fecha: $('#o-fecha').value || hoy(), estado: formOrden.estado.value, items });
});

// ---------- Pestañas y panel en el celular ----------
function cambiarPestana(nombre) {
  const modoMapa = (n) => (n === 'tareas' || n === 'ordenes' ? n : 'tiendas');
  const cambiaModo = modoMapa(nombre) !== modoMapa(pestanaActiva);
  pestanaActiva = nombre;
  document.querySelectorAll('.pestana').forEach((b) => b.classList.toggle('activa', b.dataset.pestana === nombre));
  $('#pestana-tiendas').hidden = nombre !== 'tiendas';
  $('#pestana-productos').hidden = nombre !== 'productos';
  $('#pestana-tareas').hidden = nombre !== 'tareas';
  $('#pestana-ordenes').hidden = nombre !== 'ordenes';
  $('#panel').classList.toggle('modo-tareas', nombre === 'tareas' || nombre === 'ordenes');
  if (cambiaModo) {
    render();
    encuadrar(tiendasEnMapa());
  }
}
document.querySelectorAll('.pestana').forEach((b) => b.addEventListener('click', () => cambiarPestana(b.dataset.pestana)));

// En el celular el panel es una hoja: cerrada muestra solo el título.
function alternarPanel(cerrar) {
  $('#panel').classList.toggle('cerrado', cerrar);
}
function cerrarPanelEnMovil() {
  if (esMovil()) alternarPanel(true);
}
$('#panel-cabeza').addEventListener('click', (e) => {
  if (!esMovil() || e.target.closest('.menu')) return;
  alternarPanel();
});
if (esMovil()) alternarPanel(true);

// Los botones flotantes van justo encima de la hoja, mida lo que mida.
new ResizeObserver(() =>
  document.documentElement.style.setProperty('--alto-panel', `${$('#panel').offsetHeight}px`),
).observe($('#panel'));

// Menú ⋯: se cierra al tocar fuera o al elegir algo.
document.addEventListener('click', (e) => {
  const menu = $('#menu');
  if (menu.open && (!menu.contains(e.target) || e.target.closest('.menu-caja button'))) menu.open = false;
});
$('#in-importar').addEventListener('click', () => ($('#menu').open = false));

// ---------- Mi ubicación ----------
function irAMiUbicacion(silencioso = false) {
  if (!navigator.geolocation) return;
  navigator.geolocation.getCurrentPosition(
    (pos) => mapa.setView([pos.coords.latitude, pos.coords.longitude], 15),
    () => !silencioso && alert('No se pudo obtener tu ubicación. Revisa el permiso de ubicación del navegador.'),
    { enableHighAccuracy: true, timeout: 10000 },
  );
}
$('#btn-yo').addEventListener('click', () => irAMiUbicacion());

// ---------- Respaldo ----------
$('#btn-exportar').addEventListener('click', () => {
  const blob = new Blob([db.exportar()], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `mapa-tiendas-${hoy()}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
});

$('#in-importar').addEventListener('change', async (e) => {
  const archivo = e.target.files[0];
  e.target.value = '';
  if (!archivo) return;
  if (!confirm('Las tiendas del respaldo se agregan a tu cuenta (no se borra nada de lo que ya tienes). ¿Seguir?')) return;
  await subirRespaldo(await archivo.text());
});

async function subirRespaldo(texto) {
  const conteo = $('#conteo');
  try {
    const n = await db.importar(texto, (i, total) => (conteo.textContent = `Subiendo tiendas… ${i} de ${total}`));
    alert(`Listo: se subieron ${n} tienda${n === 1 ? '' : 's'}.`);
    return true;
  } catch (err) {
    alert(`No se pudo cargar: ${err.message}. Lo que alcanzó a subir quedó guardado.`);
    return false;
  } finally {
    render();
    encuadrar(db.tiendas());
  }
}

// ---------- Cuenta ----------
const formLogin = $('#form-login');

function mensajeLogin(texto, esError = true) {
  const p = $('#login-msg');
  p.textContent = texto;
  p.classList.toggle('error', esError);
  p.hidden = !texto;
}

function mostrarLogin(texto = '') {
  $('#pantalla-login').hidden = false;
  mensajeLogin(texto);
}

const traducir = (msg) =>
  ({
    'Invalid login credentials': 'Correo o contraseña incorrectos.',
    'Email not confirmed': 'Falta confirmar el correo: abre el mensaje que te llegó (revisa también spam) y vuelve a entrar.',
    'User already registered': 'Ese correo ya tiene cuenta: toca Entrar.',
  })[msg] ?? msg;

async function enviarLogin(crear) {
  if (!formLogin.reportValidity()) return;
  const email = formLogin.email.value.trim();
  const password = formLogin.password.value;
  const botones = formLogin.querySelectorAll('button');
  botones.forEach((b) => (b.disabled = true));
  mensajeLogin('');
  try {
    const { data, error } = crear
      ? await supabase.auth.signUp({ email, password, options: { emailRedirectTo: location.origin + location.pathname } })
      : await supabase.auth.signInWithPassword({ email, password });
    if (error) return mensajeLogin(traducir(error.message));
    if (data.session) return entrar(data.session);
    mensajeLogin(`Te mandamos un correo a ${email}. Ábrelo, toca el enlace para confirmar y después entra aquí.`, false);
  } catch (err) {
    mensajeLogin(`No se pudo conectar: ${err.message}`);
  } finally {
    botones.forEach((b) => (b.disabled = false));
  }
}

formLogin.addEventListener('submit', (e) => {
  e.preventDefault();
  enviarLogin(false);
});
$('#btn-crear-cuenta').addEventListener('click', () => enviarLogin(true));
$('#btn-salir').addEventListener('click', () => supabase.auth.signOut());

let sesionActiva = null;
async function entrar(session) {
  if (sesionActiva === session.user.id) return;
  sesionActiva = session.user.id;
  $('#pantalla-login').hidden = true;
  formLogin.reset();
  $('#usuario').textContent = session.user.email;
  $('#conteo').textContent = 'Cargando tus tiendas…';
  try {
    await db.cargar();
  } catch (err) {
    alert(`No se pudieron cargar tus tiendas: ${err.message}. Revisa tu conexión y recarga la página.`);
  }
  render();
  if (db.tiendas().length) encuadrar(db.tiendas());
  else irAMiUbicacion(true);
  await ofrecerDatosDeEsteNavegador();
}

// La versión anterior guardaba en el navegador: se ofrece subir esas tiendas una vez.
async function ofrecerDatosDeEsteNavegador() {
  const marca = `${CLAVE_LOCAL}:revisado`;
  if (localStorage.getItem(marca)) return;
  let locales = null;
  try {
    locales = JSON.parse(localStorage.getItem(CLAVE_LOCAL));
  } catch {}
  const n = locales?.tiendas?.length ?? 0;
  if (!n) return;
  if (confirm(`Este navegador tiene ${n} tienda${n === 1 ? '' : 's'} guardada${n === 1 ? '' : 's'} de antes. ¿Subirlas a tu cuenta?`)) {
    if (!(await subirRespaldo(locales))) return; // si falló, se vuelve a ofrecer la próxima vez
  }
  localStorage.setItem(marca, new Date().toISOString());
}

// ---------- Inicio ----------
render();
if (!configurado) {
  mostrarLogin('Falta conectar la base de datos: completa config.js con los datos de Supabase.');
  formLogin.querySelectorAll('input, button').forEach((el) => (el.disabled = true));
} else {
  supabase.auth.onAuthStateChange((evento, session) => {
    if (session) {
      // Fuera del callback: supabase-js no permite esperar otras llamadas dentro de él.
      setTimeout(() => entrar(session), 0);
    } else if (evento === 'SIGNED_OUT') {
      sesionActiva = null;
      location.reload(); // limpia los datos de la cuenta anterior de la memoria
    }
  });
  const { data } = await supabase.auth.getSession();
  if (!data.session) mostrarLogin();
}
