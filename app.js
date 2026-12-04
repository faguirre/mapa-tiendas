import { db, normalizar, supabase, configurado, CLAVE_LOCAL } from './db.js';
import { CODIGO_PAIS } from './config.js';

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

const fmtNumero = new Intl.NumberFormat(undefined, { maximumFractionDigits: 2 });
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

const htmlWhatsApp = (tienda) => {
  const url = enlaceWhatsApp(tienda.telefono);
  return url
    ? `<a class="wa" href="${url}" target="_blank" rel="noopener">💬 WhatsApp ${esc(tienda.telefono)}</a>`
    : '';
};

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

const textoDireccion = (d) => (d.local ? `${esc(d.direccion)} · <span class="local">Local ${esc(d.local)}</span>` : esc(d.direccion));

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
  return {
    producto: normalizar($('#f-producto').value),
    desde: $('#f-desde').value,
    hasta: $('#f-hasta').value,
    tag: $('#f-tag').value,
  };
}

const coincideProducto = (f, nombre) => !f.producto || normalizar(nombre).includes(f.producto);

function cumpleFiltros(tienda, f) {
  if (f.tag && !tienda.tags.includes(f.tag)) return false;
  if (!f.producto && !f.desde && !f.hasta) return true;
  const enRango = (iso) => (!f.desde || dia(iso) >= f.desde) && (!f.hasta || dia(iso) <= f.hasta);
  // Sin filtro de producto, también cuenta el día en que se creó la tienda.
  if (!f.producto && enRango(tienda.creada)) return true;
  // Si no: algún producto de la tienda cumple el nombre y fue agregado en el rango.
  return db.productosDeTienda(tienda.id).some((v) => coincideProducto(f, v.producto.nombre) && enRango(v.agregado));
}

function tiendasFiltradas() {
  const f = leerFiltros();
  return db
    .tiendas()
    .filter((t) => cumpleFiltros(t, f))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

// ---------- Dibujar ----------
function htmlPopup(tienda, dir) {
  const f = leerFiltros();
  const otras = db.direccionesDe(tienda.id).filter((d) => d.id !== dir.id);
  const filas = db
    .productosDeTienda(tienda.id)
    .map((v) => {
      const marca = f.producto && coincideProducto(f, v.producto.nombre);
      return `<tr>
        <td>${marca ? `<span class="marca">${esc(v.producto.nombre)}</span>` : esc(v.producto.nombre)}</td>
        <td class="num">${fmtCosto(v.costo)}</td>
        <td class="fecha">${fmtFecha(v.agregado)}</td>
      </tr>`;
    })
    .join('');
  return `<div class="popup">
    <h3>${esc(tienda.nombre)}</h3>
    <div class="dir">${textoDireccion(dir)}</div>
    ${otras.length ? `<div class="dir">También en:</div><ul class="otras">${otras.map((d) => `<li>${textoDireccion(d)}</li>`).join('')}</ul>` : ''}
    ${htmlWhatsApp(tienda)}
    ${htmlLinks(tienda)}
    <div>${tienda.tags.map((t) => `<span class="chip">${esc(t)}</span>`).join('')}</div>
    ${filas ? `<table>${filas}</table>` : '<p class="vacio">Sin productos todavía.</p>'}
    <div class="botones">
      <button data-accion="editar" data-id="${tienda.id}">Editar / agregar productos</button>
      <button data-accion="mover" data-id="${tienda.id}" data-dir="${dir.id}">Mover pin</button>
      <button data-accion="borrar" data-id="${tienda.id}" class="peligro">Borrar</button>
    </div>
  </div>`;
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

  const tagSel = $('#f-tag');
  const tagActual = tagSel.value;
  tagSel.innerHTML =
    '<option value="">Todos</option>' + db.tags().map((t) => `<option value="${esc(t)}">${esc(t)}</option>`).join('');
  tagSel.value = db.tags().includes(tagActual) ? tagActual : '';

  // Pines.
  const visibles = tiendasFiltradas();
  grupo.clearLayers();
  marcadores.clear();
  for (const t of visibles) {
    for (const d of db.direccionesDe(t.id)) {
      const m = L.marker([d.lat, d.lng], { title: t.nombre }).bindPopup(() => htmlPopup(t, d), opcionesPopup());
      marcadores.set(d.id, m);
      grupo.addLayer(m);
    }
  }

  // Lista.
  const total = db.tiendas().length;
  $('#resumen').textContent = total ? `· ${visibles.length === total ? total : `${visibles.length} de ${total}`}` : '';
  const f0 = leerFiltros();
  const activos = [f0.desde || f0.hasta, f0.tag].filter(Boolean).length;
  $('#filtros-activos').hidden = !activos;
  $('#filtros-activos').textContent = activos;
  $('#btn-limpiar').hidden = !(activos || f0.producto);
  $('#conteo').textContent = total
    ? visibles.length === total
      ? `${total} tienda${total === 1 ? '' : 's'}`
      : `${visibles.length} de ${total} tiendas con estos filtros`
    : '';
  const f = leerFiltros();
  $('#lista-tiendas').innerHTML = total
    ? visibles
        .map((t) => {
          const prods = db.productosDeTienda(t.id);
          const relevantes = f.producto ? prods.filter((v) => coincideProducto(f, v.producto.nombre)) : prods;
          const nombres = relevantes.slice(0, 4).map((v) => esc(v.producto.nombre)).join(', ');
          const extra = relevantes.length > 4 ? ` y ${relevantes.length - 4} más` : '';
          const dirs = db.direccionesDe(t.id);
          const masDirs = dirs.length > 1 ? ` <span class="chip">+${dirs.length - 1} dirección${dirs.length > 2 ? 'es' : ''}</span>` : '';
          return `<li data-id="${t.id}">
            <div class="nombre">${esc(t.nombre)}</div>
            <div class="dir">${dirs[0] ? textoDireccion(dirs[0]) : ''}${masDirs}</div>
            ${htmlWhatsApp(t)}
            ${htmlLinks(t)}
            ${prods.length ? `<div class="prods">${nombres}${extra}</div>` : ''}
            ${t.tags.map((tag) => `<span class="chip">${esc(tag)}</span>`).join('')}
          </li>`;
        })
        .join('')
    : '<li class="vacio" style="border:0;cursor:default">Todavía no hay tiendas. Toca <b>+ Tienda</b> para agregar la primera.</li>';

  // Tabla de productos.
  const resumen = db.resumenProductos();
  $('#tabla-productos').innerHTML = resumen.length
    ? resumen
        .map(
          (p) => `<tr data-id="${p.id}" data-nombre="${esc(p.nombre)}">
            <td class="col-nombre">${esc(p.nombre)}</td><td>${p.tiendas}</td><td>${fmtCosto(p.costoMin)}</td>
            <td class="acciones-prod">
              <button type="button" class="btn-mini" data-accion="renombrar" aria-label="Cambiar nombre">✏️</button>
              ${p.tiendas ? '' : '<button type="button" class="btn-mini" data-accion="borrar-prod" aria-label="Borrar producto">🗑️</button>'}
            </td>
          </tr>`,
        )
        .join('')
    : '<tr><td colspan="4" class="vacio">Sin productos todavía.</td></tr>';
}

function encuadrar(tiendas) {
  const puntos = tiendas.flatMap((t) => db.direccionesDe(t.id)).map((d) => [d.lat, d.lng]);
  if (!puntos.length) return;
  if (puntos.length === 1) {
    // Al abrir la app el mapa todavía no tiene zoom (getZoom() daría undefined).
    const zoomActual = mapa._loaded ? mapa.getZoom() : 0;
    mapa.setView(puntos[0], Math.max(zoomActual, 15));
  } else {
    mapa.fitBounds(L.latLngBounds(puntos), { padding: [40, 40], maxZoom: 16 });
  }
}

// Abre el pin de una dirección (o el de la primera dirección de la tienda).
function mostrarTienda(id, direccionId = null) {
  const m = marcadores.get(direccionId ?? db.direccionesDe(id)[0]?.id);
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

function agregarFila(nombre = '', costo = '') {
  const ultima = filas.lastElementChild;
  if (!nombre && ultima && !ultima.querySelector('.in-nombre').value.trim()) return ultima; // ya hay una vacía
  const fila = document.createElement('div');
  fila.className = 'fila-producto';
  fila.innerHTML = `
    <div class="celda-producto">
      <input class="in-nombre" list="lista-productos" placeholder="Producto" autocomplete="off" value="${esc(nombre)}" />
      <span class="nuevo" hidden>nuevo</span>
    </div>
    <input class="in-costo" inputmode="decimal" placeholder="$" autocomplete="off" value="${esc(costo)}" />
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
  $('#btn-link').hidden = false;
  if (tienda) {
    form.nombre.value = tienda.nombre;
    form.telefono.value = tienda.telefono;
    tienda.links.forEach((u) => agregarLink(u));
    form.tags.value = tienda.tags.join(', ');
    db.direccionesDe(tienda.id).forEach((d) => agregarDireccion(d));
  }
  if (!filasDir.children.length) agregarDireccion();
  if (tienda) {
    for (const v of db.productosDeTienda(tienda.id)) {
      agregarFila(v.producto.nombre, v.costo == null ? '' : fmtNumero.format(v.costo));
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
  const telefono = form.telefono.value.trim();
  if (!nombre) return errorFormulario('Falta el nombre de la tienda.'), form.nombre.focus();
  if (telefono && !enlaceWhatsApp(telefono)) {
    form.telefono.focus();
    return errorFormulario('El teléfono parece incompleto. Escríbelo con código de país, ej: +56 9 1234 5678.');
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
    productos.push({ nombre: nombreProd, costo });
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
    tienda = await db.guardarTienda({ id: editandoId, nombre, telefono, links, tags, direcciones, productos });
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
  if (btn.dataset.accion === 'editar') {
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
    if (confirm(`¿Borrar "${tienda.nombre}" y su lista de productos? Los productos siguen en la tabla.`)) {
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

// ---------- Filtros ----------
for (const id of ['#f-producto', '#f-desde', '#f-hasta', '#f-tag']) {
  $(id).addEventListener('input', render);
  $(id).addEventListener('change', () => {
    render();
    encuadrar(tiendasFiltradas());
  });
}

document.querySelectorAll('.atajos button').forEach((b) =>
  b.addEventListener('click', () => {
    const r = b.dataset.rango;
    $('#f-desde').value = r === 'hoy' ? hoy() : haceDias(Number(r) - 1);
    $('#f-hasta').value = hoy();
    render();
    encuadrar(tiendasFiltradas());
  }),
);

$('#btn-limpiar').addEventListener('click', () => {
  ['#f-producto', '#f-desde', '#f-hasta', '#f-tag'].forEach((id) => ($(id).value = ''));
  render();
  encuadrar(db.tiendas());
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
  $('#f-producto').value = tr.dataset.nombre;
  cambiarPestana('tiendas');
  render();
  encuadrar(tiendasFiltradas());
});

// ---------- Pestañas y panel en el celular ----------
function cambiarPestana(nombre) {
  document.querySelectorAll('.pestana').forEach((b) => b.classList.toggle('activa', b.dataset.pestana === nombre));
  $('#pestana-tiendas').hidden = nombre !== 'tiendas';
  $('#pestana-productos').hidden = nombre !== 'productos';
}
document.querySelectorAll('.pestana').forEach((b) => b.addEventListener('click', () => cambiarPestana(b.dataset.pestana)));

// En el celular el panel es una hoja: cerrada muestra solo el título y el buscador.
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
