// ================================================================
// Empleado/inicio.js — Pantalla del empleado (rol 7)
// El Rincon en las Arboledas
//
// Una sola consulta (/empleado/datos) pinta todo. Cada accion
// (checar, palomear, tomar producto) vuelve a pedirla al terminar,
// asi la pantalla siempre muestra lo que dice la base y no lo que el
// navegador supone. Palomear responde al instante y, si el servidor
// no lo acepta, se regresa como estaba.
//
// El dia de negocio lo decide el servidor; aqui nunca se deduce de
// la hora del celular. El reloj de la tarjeta es solo de referencia.
// ================================================================

import { crearAviso, entrada, vibrar, sinMovimiento } from '../Gestion/movimiento.js';

const $ = (id) => document.getElementById(id);
const avisar = crearAviso($('aviso'));

const DIAS  = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado', 'domingo'];
const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio',
               'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

const ESTADOS = {
    TRABAJA:    'Te toca',
    DESCANSA:   'Descansas',
    FESTIVO:    'Festivo',
    FALTA:      'Falta',
    PERMISO:    'Permiso',
    VACACIONES: 'Vacaciones',
};

const estado = {
    datos: null,
    productos: null,      // se piden la primera vez que se abre el buscador
    elegido: null,
    sellarAlPintar: false,
    pintado: new Set(),   // listas que ya hicieron su entrada
};

// ── Utilidades ──────────────────────────────────────────────────

function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** AAAA-MM-DD → partes, sin pasar por Date.parse (que lo lee en UTC). */
function partes(iso) {
    const [a, m, d] = iso.split('-').map(Number);
    const f = new Date(a, m - 1, d);
    return { dia: d, mes: MESES[m - 1], semana: DIAS[(f.getDay() + 6) % 7] };
}

function cap(t) {
    return t ? t.charAt(0).toUpperCase() + t.slice(1) : '';
}

function fechaLarga(iso) {
    const p = partes(iso);
    return `${p.semana} ${p.dia} de ${p.mes}`;
}

function sinAcentos(t) {
    return String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}

/** Pinta una lista y, solo la primera vez, la hace entrar escalonada. */
function pintarLista(id, html) {
    const el = $(id);
    el.innerHTML = html;
    if (!estado.pintado.has(id)) {
        estado.pintado.add(id);
        entrada(el);
    }
}

/**
 * fetch con JSON. Si la sesion vencio, el servidor contesta con la
 * pagina de login (HTML): se manda ahi en vez de fallar en silencio.
 */
async function pedir(url, opciones = {}) {
    const res = await fetch(url, {
        ...opciones,
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    });
    const tipo = res.headers.get('content-type') || '';
    if (!tipo.includes('application/json')) {
        window.location.href = '/login?expired';
        throw new Error('sesion');
    }
    const cuerpo = await res.json();
    if (!res.ok) {
        const error = new Error(cuerpo.mensaje || 'No se pudo completar.');
        error.cuerpo = cuerpo;
        throw error;
    }
    return cuerpo;
}

// ── Carga ───────────────────────────────────────────────────────

async function cargar() {
    try {
        estado.datos = await pedir('/empleado/datos');
        pintar();
    } catch (e) {
        if (e.message !== 'sesion') avisar('No se pudo cargar tu información. Revisa tu conexión.', true);
    } finally {
        $('principal').dataset.estado = 'listo';
    }
}

function pintar() {
    const d = estado.datos;
    $('fechaHoy').textContent = cap(fechaLarga(d.hoy));
    pintarHoy();
    pintarTareas();
    pintarProducto();
    pintarSemana();
    pintarFaltas();
}

// ── Reloj y "llevas" ────────────────────────────────────────────

function minutosDe(hhmm) {
    const [h, m] = String(hhmm || '').split(':').map(Number);
    return Number.isFinite(h) && Number.isFinite(m) ? h * 60 + m : null;
}

function tic() {
    const ahora = new Date();
    $('relojHora').textContent = String(ahora.getHours()).padStart(2, '0');
    $('relojMin').textContent = String(ahora.getMinutes()).padStart(2, '0');

    // Tiempo en turno desde la ultima entrada abierta (a lo mucho 20 h).
    const el = $('llevas');
    const checadas = (estado.datos && estado.datos.checadas) || [];
    const ultima = checadas[checadas.length - 1];
    const desde = ultima && ultima.n_tipo === 'ENTRADA' ? minutosDe(ultima.h_hora) : null;
    if (desde === null) { el.hidden = true; return; }
    let dif = ahora.getHours() * 60 + ahora.getMinutes() - desde;
    if (dif < 0) dif += 24 * 60;                 // entro antes de medianoche
    if (dif > 20 * 60) { el.hidden = true; return; }
    const h = Math.floor(dif / 60);
    const m = dif % 60;
    el.innerHTML = `Llevas <b>${h ? `${h} h ` : ''}${m} min</b> en turno`;
    el.hidden = false;
}

// ── Hoy y checada ───────────────────────────────────────────────

function diaDeHoy() {
    return (estado.datos.semana || []).find((x) => x.d_fecha === estado.datos.hoy) || null;
}

function pintarHoy() {
    const hoy = diaDeHoy();
    const est = hoy ? hoy.n_estado : 'DESCANSA';
    const el = $('estadoHoy');
    el.dataset.estado = est;

    let texto = ESTADOS[est] || est;
    if (est === 'TRABAJA') texto = 'Hoy te toca';
    if (est === 'DESCANSA') texto = 'Hoy descansas';
    if (est === 'FESTIVO' && hoy.n_festivo) texto = `Festivo · ${hoy.n_festivo}`;
    el.textContent = texto;

    const checadas = estado.datos.checadas || [];
    const ultima = checadas[checadas.length - 1];
    const sigue = ultima && ultima.n_tipo === 'ENTRADA' ? 'SALIDA' : 'ENTRADA';

    const btn = $('btnChecar');
    if (!btn.classList.contains('is-listo')) {
        btn.dataset.tipo = sigue;
        $('btnChecarTexto').textContent = sigue === 'ENTRADA' ? 'Checar entrada' : 'Checar salida';
        $('btnChecarIcono').className = `bi ${sigue === 'ENTRADA' ? 'bi-fingerprint' : 'bi-box-arrow-right'}`;
    }
    btn.disabled = false;

    let titulo = 'Tu turno de hoy';
    if (ultima && ultima.n_tipo === 'ENTRADA') titulo = `Entraste a las ${ultima.h_hora}`;
    else if (ultima) titulo = `Saliste a las ${ultima.h_hora}`;
    else if (est === 'DESCANSA') titulo = 'Que descanses';
    $('tituloHoy').textContent = titulo;

    $('checadasHoy').innerHTML = checadas.map((c) => `
        <li><i class="bi ${c.n_tipo === 'ENTRADA' ? 'bi-box-arrow-in-right' : 'bi-box-arrow-right'}" aria-hidden="true"></i>
            ${c.n_tipo === 'ENTRADA' ? 'Entrada' : 'Salida'} <b>${esc(c.h_hora)}</b></li>`).join('');
    tic();
}

function onda(boton, ev) {
    if (sinMovimiento()) return;
    const r = boton.getBoundingClientRect();
    const o = document.createElement('span');
    o.className = 'emp-onda';
    o.style.left = `${(ev && ev.clientX ? ev.clientX - r.left : r.width / 2)}px`;
    o.style.top = `${(ev && ev.clientY ? ev.clientY - r.top : r.height / 2)}px`;
    boton.appendChild(o);
    o.addEventListener('animationend', () => o.remove(), { once: true });
}

async function checar(ev) {
    const btn = $('btnChecar');
    if (btn.disabled) return;
    const tipo = btn.dataset.tipo;
    onda(btn, ev);
    btn.disabled = true;
    btn.classList.add('is-esperando');
    $('btnChecarIcono').className = 'bi bi-arrow-repeat';
    try {
        const r = await pedir('/empleado/checar', { method: 'POST', body: JSON.stringify({ tipo }) });
        vibrar(30);
        btn.classList.remove('is-esperando');
        btn.classList.add('is-listo');
        $('btnChecarIcono').className = 'bi bi-check-lg';
        $('btnChecarTexto').textContent = tipo === 'ENTRADA' ? '¡Entrada registrada!' : '¡Salida registrada!';
        avisar(r.mensaje);
        await cargar();
        setTimeout(() => {
            btn.classList.remove('is-listo');
            pintarHoy();
        }, 1400);
    } catch (e) {
        btn.classList.remove('is-esperando');
        if (e.message !== 'sesion') avisar(e.message, true);
        await cargar();
    }
}

// ── Tareas ──────────────────────────────────────────────────────

function pintarTareas() {
    const tareas = estado.datos.tareas || [];
    const hechas = tareas.filter((t) => Number(t.f_hecha) === 1).length;
    actualizarAvance(hechas, tareas.length);

    if (!tareas.length) {
        const hoy = diaDeHoy();
        pintarLista('listaTareas', `<li><p class="emp-vacio">${
            hoy && hoy.n_estado === 'TRABAJA' ? 'Hoy no tienes tareas asignadas.' : 'Hoy no tienes tareas.'}</p></li>`);
        return;
    }

    pintarLista('listaTareas', tareas.map((t) => {
        const hecha = Number(t.f_hecha) === 1;
        return `
        <li>
            <button type="button" class="emp-tarea" data-id="${Number(t.id_tarea)}" aria-pressed="${hecha}">
                <span class="emp-tarea__caja" aria-hidden="true"><i class="bi bi-check-lg"></i></span>
                <span class="emp-tarea__texto">
                    <span class="emp-tarea__titulo">${esc(t.n_titulo)}</span>
                    ${t.n_detalle ? `<span class="emp-tarea__detalle">${esc(t.n_detalle)}</span>` : ''}
                    ${hecha ? `<span class="emp-tarea__hecha">Hecha a las ${esc(t.h_hecha)}</span>` : ''}
                </span>
            </button>
        </li>`;
    }).join('') + (hechas === tareas.length
        ? '<li class="emp-tareas-listas"><i class="bi bi-stars" aria-hidden="true"></i> ¡Todas listas por hoy!</li>'
        : ''));
}

function actualizarAvance(hechas, total) {
    $('contadorTareas').textContent = total ? `${hechas} de ${total}` : '';
    const barra = $('progresoTareas');
    barra.hidden = !total;
    barra.style.setProperty('--avance', total ? `${Math.round((hechas / total) * 100)}%` : '0%');
}

async function palomear(boton) {
    const id = Number(boton.dataset.id);
    const hecha = boton.getAttribute('aria-pressed') === 'true';

    // Respuesta inmediata: se marca ya y se confirma con el servidor.
    boton.setAttribute('aria-pressed', String(!hecha));
    boton.classList.add('is-enviando');
    vibrar(12);
    const tareas = estado.datos.tareas || [];
    const t = tareas.find((x) => Number(x.id_tarea) === id);
    if (t) t.f_hecha = hecha ? 0 : 1;
    actualizarAvance(tareas.filter((x) => Number(x.f_hecha) === 1).length, tareas.length);

    try {
        const r = await pedir(`/empleado/tareas/${id}`, { method: hecha ? 'DELETE' : 'POST' });
        if (t) t.h_hecha = hecha ? null : (r.h_hecha || null);
        // Se repinta cuando la palomita termino de dibujarse.
        setTimeout(pintarTareas, sinMovimiento() ? 0 : 380);
    } catch (e) {
        boton.setAttribute('aria-pressed', String(hecha));   // se regresa
        boton.classList.remove('is-enviando');
        if (e.message !== 'sesion') avisar(e.message, true);
        await cargar();
    }
}

// ── Producto de la semana ───────────────────────────────────────

function pintarProducto() {
    const p = estado.datos.producto;
    const ficha = $('ficha');
    const cuerpo = $('fichaCuerpo');

    if (p) {
        cerrarElegir(false);
        cuerpo.innerHTML = `
            <p class="emp-ficha__rotulo">Esta semana tomaste</p>
            <p class="emp-ficha__producto">${esc(p.n_producto)}</p>
            <p class="emp-ficha__cuando">El ${esc(fechaLarga(p.d_dia))}, a las ${esc(p.h_hora)}</p>
            <span class="emp-ficha__sello">TOMADO</span>`;
        ficha.classList.add('is-tomado');
        ficha.classList.toggle('is-recien', estado.sellarAlPintar);
        if (estado.sellarAlPintar) vibrar([20, 60, 30]);
        estado.sellarAlPintar = false;
        return;
    }

    ficha.classList.remove('is-recien', 'is-tomado');
    const abierto = $('elegirEnvoltura').classList.contains('is-abierto');
    cuerpo.innerHTML = `
        <p class="emp-ficha__rotulo">Disponible</p>
        <p class="emp-ficha__producto">Tienes un producto gratis esta semana</p>
        <p class="emp-ficha__cuando">Se renueva el lunes.</p>
        <div class="emp-ficha__boton" ${abierto ? 'hidden' : ''}>
            <button type="button" class="emp-boton" id="btnElegir"><i class="bi bi-search" aria-hidden="true"></i> Elegir producto</button>
        </div>`;
    $('btnElegir').addEventListener('click', abrirElegir);
}

async function abrirElegir() {
    const env = $('elegirEnvoltura');
    env.classList.add('is-abierto');
    $('elegir').inert = false;
    const b = $('btnElegir');
    if (b) b.parentElement.hidden = true;
    // El foco espera a que el panel se abra, para no brincar la pagina.
    setTimeout(() => $('buscarProducto').focus({ preventScroll: true }), sinMovimiento() ? 0 : 200);
    env.scrollIntoView({ behavior: sinMovimiento() ? 'auto' : 'smooth', block: 'nearest' });

    if (!estado.productos) {
        $('listaProductos').innerHTML = [1, 2, 3].map(() =>
            '<li style="padding:10px 14px"><span class="g-esqueleto" style="height:30px"></span></li>').join('');
        try {
            estado.productos = await pedir('/empleado/productos');
        } catch (e) {
            if (e.message !== 'sesion') avisar('No se pudieron cargar los productos.', true);
            estado.productos = null;
            return;
        }
    }
    pintarProductos(true);
}

function cerrarElegir(enfocar = true) {
    $('elegirEnvoltura').classList.remove('is-abierto');
    $('elegir').inert = true;
    $('confirmar').hidden = true;
    $('buscarProducto').value = '';
    estado.elegido = null;
    const b = $('btnElegir');
    if (b) {
        b.parentElement.hidden = false;
        if (enfocar) b.focus();
    }
}

function pintarProductos(animar = false) {
    const q = sinAcentos($('buscarProducto').value.trim());
    const lista = (estado.productos || []).filter((p) =>
        !q || sinAcentos(`${p.n_producto} ${p.n_categoria}`).includes(q));

    const el = $('listaProductos');
    el.innerHTML = lista.length
        ? lista.slice(0, 80).map((p) => `
            <li>
                <button type="button" class="emp-producto" data-id="${Number(p.id_producto)}">
                    <span>
                        <span class="emp-producto__nombre">${esc(p.n_producto)}</span>
                        <span class="emp-producto__cat">${esc(p.n_categoria)}</span>
                    </span>
                </button>
            </li>`).join('')
        : `<li><p class="emp-vacio">${q ? 'No hay productos con ese nombre.' : 'No hay productos disponibles.'}</p></li>`;
    if (animar) entrada(el);
}

function elegir(boton) {
    const id = Number(boton.dataset.id);
    estado.elegido = (estado.productos || []).find((p) => Number(p.id_producto) === id) || null;
    if (!estado.elegido) return;
    document.querySelectorAll('.emp-producto.is-elegido').forEach((b) => b.classList.remove('is-elegido'));
    boton.classList.add('is-elegido');
    $('confirmarTexto').textContent = `¿Tomar ${estado.elegido.n_producto}?`;
    const c = $('confirmar');
    c.hidden = true;
    void c.offsetWidth;                // reinicia la entrada
    c.hidden = false;
    c.scrollIntoView({ behavior: sinMovimiento() ? 'auto' : 'smooth', block: 'nearest' });
    $('btnTomarProducto').focus({ preventScroll: true });
}

function cancelarEleccion() {
    estado.elegido = null;
    $('confirmar').hidden = true;
    document.querySelectorAll('.emp-producto.is-elegido').forEach((b) => b.classList.remove('is-elegido'));
    $('buscarProducto').focus();
}

async function tomar() {
    if (!estado.elegido) return;
    const btn = $('btnTomarProducto');
    btn.disabled = true;
    try {
        const r = await pedir('/empleado/producto', {
            method: 'POST',
            body: JSON.stringify({ idProducto: Number(estado.elegido.id_producto) }),
        });
        avisar(r.mensaje);
        estado.sellarAlPintar = true;
    } catch (e) {
        if (e.message !== 'sesion') avisar(e.message, true);
    } finally {
        btn.disabled = false;
    }
    await cargar();
    $('ficha').scrollIntoView({ behavior: sinMovimiento() ? 'auto' : 'smooth', block: 'center' });
}

// ── Semana ──────────────────────────────────────────────────────

function pintarSemana() {
    const semana = estado.datos.semana || [];
    if (!semana.length) {
        pintarLista('semana', '<li><p class="emp-vacio">Todavía no tienes horario.</p></li>');
        $('rangoSemana').textContent = '';
        return;
    }

    const ini = partes(semana[0].d_fecha);
    const fin = partes(semana[semana.length - 1].d_fecha);
    $('rangoSemana').textContent = `${ini.dia} ${ini.mes.slice(0, 3)} – ${fin.dia} ${fin.mes.slice(0, 3)}`;

    pintarLista('semana', semana.map((d) => {
        const p = partes(d.d_fecha);
        const esHoy = Number(d.f_hoy) === 1;
        let estadoTexto = ESTADOS[d.n_estado] || d.n_estado;
        let nota = '';
        if (d.n_estado === 'TRABAJA') estadoTexto = 'Trabajas';
        if (d.n_estado === 'FESTIVO' && d.n_festivo) nota = d.n_festivo;
        else if (d.n_nota) nota = d.n_nota;

        const horas = d.h_entrada
            ? `${esc(d.h_entrada)} – ${esc(d.h_salida || '…')}`
            : '';

        return `
        <li class="emp-dia ${esHoy ? 'is-hoy' : ''} ${d.d_fecha < estado.datos.hoy ? 'is-pasado' : ''}" data-estado="${esc(d.n_estado)}">
            <span class="emp-dia__nombre">${cap(p.semana.slice(0, 3))}<span class="emp-dia__fecha">${p.dia} ${p.mes.slice(0, 3)}</span></span>
            <span class="emp-dia__estado">${esc(estadoTexto)}${esHoy ? '<span class="emp-dia__hoy">Hoy</span>' : ''}${nota ? `<small>${esc(nota)}</small>` : ''}</span>
            <span class="emp-dia__horas">${horas}</span>
        </li>`;
    }).join(''));
}

// ── Faltas ──────────────────────────────────────────────────────

function pintarFaltas() {
    const faltas = estado.datos.faltas || [];
    pintarLista('faltas', faltas.length
        ? faltas.map((f) => `
            <li class="emp-falta" data-estado="${esc(f.n_tipo)}">
                <span>
                    <span class="emp-falta__tipo">${esc(ESTADOS[f.n_tipo] || f.n_tipo)}</span>
                    ${f.n_nota ? `<span class="emp-falta__nota">${esc(f.n_nota)}</span>` : ''}
                </span>
                <span class="emp-falta__fecha">${esc(cap(fechaLarga(f.d_fecha)))}</span>
            </li>`).join('')
        : '<li class="emp-falta emp-falta--ok"><i class="bi bi-patch-check-fill" aria-hidden="true"></i> Sin faltas ni permisos. ¡Bien!</li>');
}

// ── Eventos ─────────────────────────────────────────────────────

$('btnChecar').addEventListener('click', checar);

$('listaTareas').addEventListener('click', (ev) => {
    const b = ev.target.closest('.emp-tarea');
    if (b && !b.classList.contains('is-enviando')) palomear(b);
});

$('buscarProducto').addEventListener('input', () => {
    $('confirmar').hidden = true;
    estado.elegido = null;
    pintarProductos();
});
$('buscarProducto').addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape') cerrarElegir();
});
$('btnCerrarElegir').addEventListener('click', () => cerrarElegir());
$('listaProductos').addEventListener('click', (ev) => {
    const b = ev.target.closest('.emp-producto');
    if (b) elegir(b);
});
$('btnCancelarProducto').addEventListener('click', cancelarEleccion);
$('btnTomarProducto').addEventListener('click', tomar);

// Al volver a la pestaña (el celular estuvo bloqueado), se refresca.
document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') cargar();
});

// El reloj se mueve con el minuto; el "llevas" con el.
tic();
setTimeout(() => { tic(); setInterval(tic, 60_000); }, (60 - new Date().getSeconds()) * 1000);

cargar();
