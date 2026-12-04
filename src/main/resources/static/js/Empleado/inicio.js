// ================================================================
// Empleado/inicio.js — Pantalla del empleado (rol 7)
// El Rincon en las Arboledas
//
// Una sola consulta (/empleado/datos) pinta todo. Cada accion
// (checar, palomear, tomar producto) vuelve a pedirla al terminar,
// asi la pantalla siempre muestra lo que dice la base y no lo que el
// navegador supone.
//
// El dia de negocio lo decide el servidor; aqui nunca se deduce de
// la hora del celular.
// ================================================================

const $ = (id) => document.getElementById(id);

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

let avisoTimer = null;
function avisar(texto, esError = false) {
    const el = $('aviso');
    el.textContent = texto;
    el.classList.toggle('is-error', esError);
    el.hidden = false;
    clearTimeout(avisoTimer);
    avisoTimer = setTimeout(() => { el.hidden = true; }, esError ? 7000 : 4000);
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
    btn.dataset.tipo = sigue;
    btn.disabled = false;
    $('btnChecarTexto').textContent = sigue === 'ENTRADA' ? 'Checar entrada' : 'Checar salida';
    $('tituloHoy').textContent = ultima && ultima.n_tipo === 'ENTRADA'
        ? `Entraste a las ${ultima.h_hora}`
        : (checadas.length ? 'Ya checaste tu salida' : 'Tu turno de hoy');

    $('checadasHoy').innerHTML = checadas.map((c) => `
        <li><i class="bi ${c.n_tipo === 'ENTRADA' ? 'bi-box-arrow-in-right' : 'bi-box-arrow-right'}" aria-hidden="true"></i>
            ${c.n_tipo === 'ENTRADA' ? 'Entrada' : 'Salida'} <b>${esc(c.h_hora)}</b></li>`).join('');
}

async function checar() {
    const btn = $('btnChecar');
    const tipo = btn.dataset.tipo;
    btn.disabled = true;
    try {
        const r = await pedir('/empleado/checar', { method: 'POST', body: JSON.stringify({ tipo }) });
        avisar(r.mensaje);
    } catch (e) {
        if (e.message !== 'sesion') avisar(e.message, true);
    }
    await cargar();
}

// ── Tareas ──────────────────────────────────────────────────────

function pintarTareas() {
    const tareas = estado.datos.tareas || [];
    const hechas = tareas.filter((t) => Number(t.f_hecha) === 1).length;
    $('contadorTareas').textContent = tareas.length ? `${hechas} de ${tareas.length}` : '';

    if (!tareas.length) {
        const hoy = diaDeHoy();
        $('listaTareas').innerHTML = `<li><p class="emp-vacio">${
            hoy && hoy.n_estado === 'TRABAJA' ? 'Hoy no tienes tareas asignadas.' : 'Hoy no tienes tareas.'}</p></li>`;
        return;
    }

    $('listaTareas').innerHTML = tareas.map((t) => {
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
    }).join('');
}

async function palomear(boton) {
    const id = boton.dataset.id;
    const hecha = boton.getAttribute('aria-pressed') === 'true';
    boton.disabled = true;
    try {
        await pedir(`/empleado/tareas/${id}`, { method: hecha ? 'DELETE' : 'POST' });
    } catch (e) {
        if (e.message !== 'sesion') avisar(e.message, true);
    }
    await cargar();
}

// ── Producto de la semana ───────────────────────────────────────

function pintarProducto() {
    const p = estado.datos.producto;
    const ficha = $('ficha');
    const cuerpo = $('fichaCuerpo');

    if (p) {
        $('elegir').hidden = true;
        cuerpo.innerHTML = `
            <p class="emp-ficha__rotulo">Esta semana tomaste</p>
            <p class="emp-ficha__producto">${esc(p.n_producto)}</p>
            <p class="emp-ficha__cuando">El ${esc(fechaLarga(p.d_dia))}, a las ${esc(p.h_hora)}</p>
            <span class="emp-ficha__sello">TOMADO</span>`;
        ficha.classList.add('is-tomado');
        ficha.classList.toggle('is-recien', estado.sellarAlPintar);
        estado.sellarAlPintar = false;
        return;
    }

    ficha.classList.remove('is-recien', 'is-tomado');
    cuerpo.innerHTML = `
        <p class="emp-ficha__rotulo">Disponible</p>
        <p class="emp-ficha__producto">Tienes un producto gratis esta semana</p>
        <p class="emp-ficha__cuando">Se renueva el lunes.</p>
        <div><button type="button" class="emp-boton" id="btnElegir">Elegir producto</button></div>`;
    $('btnElegir').addEventListener('click', abrirElegir);
    // Si el buscador ya estaba abierto (se recargo a media eleccion), sigue abierto.
    $('btnElegir').hidden = !$('elegir').hidden;
}

async function abrirElegir() {
    $('elegir').hidden = false;
    $('btnElegir').hidden = true;
    $('buscarProducto').focus();
    if (!estado.productos) {
        $('listaProductos').innerHTML = '<li><p class="emp-vacio">Cargando productos…</p></li>';
        try {
            estado.productos = await pedir('/empleado/productos');
        } catch (e) {
            if (e.message !== 'sesion') avisar('No se pudieron cargar los productos.', true);
            estado.productos = null;
            return;
        }
    }
    pintarProductos();
}

function pintarProductos() {
    const q = sinAcentos($('buscarProducto').value.trim());
    const lista = (estado.productos || []).filter((p) =>
        !q || sinAcentos(`${p.n_producto} ${p.n_categoria}`).includes(q));

    $('listaProductos').innerHTML = lista.length
        ? lista.slice(0, 80).map((p) => `
            <li>
                <button type="button" class="emp-producto" data-id="${Number(p.id_producto)}">
                    <span class="emp-producto__nombre">${esc(p.n_producto)}</span>
                    <span class="emp-producto__cat">${esc(p.n_categoria)}</span>
                </button>
            </li>`).join('')
        : `<li><p class="emp-vacio">${q ? 'No hay productos con ese nombre.' : 'No hay productos disponibles.'}</p></li>`;
}

function elegir(boton) {
    const id = Number(boton.dataset.id);
    estado.elegido = (estado.productos || []).find((p) => Number(p.id_producto) === id) || null;
    if (!estado.elegido) return;
    $('confirmarTexto').textContent = `¿Tomar ${estado.elegido.n_producto}?`;
    $('confirmar').hidden = false;
    $('btnTomarProducto').focus();
}

function cancelarEleccion() {
    estado.elegido = null;
    $('confirmar').hidden = true;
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
        estado.elegido = null;
        $('confirmar').hidden = true;
        $('buscarProducto').value = '';
    }
    await cargar();
}

// ── Semana ──────────────────────────────────────────────────────

function pintarSemana() {
    const semana = estado.datos.semana || [];
    if (!semana.length) {
        $('semana').innerHTML = '<li><p class="emp-vacio">Todavía no tienes horario.</p></li>';
        $('rangoSemana').textContent = '';
        return;
    }

    const ini = partes(semana[0].d_fecha);
    const fin = partes(semana[semana.length - 1].d_fecha);
    $('rangoSemana').textContent = `${ini.dia} ${ini.mes.slice(0, 3)} – ${fin.dia} ${fin.mes.slice(0, 3)}`;

    $('semana').innerHTML = semana.map((d) => {
        const p = partes(d.d_fecha);
        let estadoTexto = ESTADOS[d.n_estado] || d.n_estado;
        let nota = '';
        if (d.n_estado === 'TRABAJA') estadoTexto = 'Trabajas';
        if (d.n_estado === 'FESTIVO' && d.n_festivo) nota = d.n_festivo;
        else if (d.n_nota) nota = d.n_nota;

        const horas = d.h_entrada
            ? `${esc(d.h_entrada)} – ${esc(d.h_salida || '…')}`
            : '';

        return `
        <li class="emp-dia ${Number(d.f_hoy) === 1 ? 'is-hoy' : ''}" data-estado="${esc(d.n_estado)}">
            <span class="emp-dia__nombre">${cap(p.semana.slice(0, 3))}<span class="emp-dia__fecha">${p.dia} ${p.mes.slice(0, 3)}</span></span>
            <span class="emp-dia__estado">${esc(estadoTexto)}${nota ? `<small>${esc(nota)}</small>` : ''}</span>
            <span class="emp-dia__horas">${horas}</span>
        </li>`;
    }).join('');
}

// ── Faltas ──────────────────────────────────────────────────────

function pintarFaltas() {
    const faltas = estado.datos.faltas || [];
    $('faltas').innerHTML = faltas.length
        ? faltas.map((f) => `
            <li class="emp-falta">
                <span>
                    <span class="emp-falta__tipo" data-tipo="${esc(f.n_tipo)}">${esc(ESTADOS[f.n_tipo] || f.n_tipo)}</span>
                    ${f.n_nota ? `<span class="emp-falta__nota">${esc(f.n_nota)}</span>` : ''}
                </span>
                <span class="emp-falta__fecha">${esc(cap(fechaLarga(f.d_fecha)))}</span>
            </li>`).join('')
        : '<li><p class="emp-vacio">Sin faltas ni permisos. ¡Bien!</p></li>';
}

// ── Eventos ─────────────────────────────────────────────────────

$('btnChecar').addEventListener('click', checar);

$('listaTareas').addEventListener('click', (ev) => {
    const b = ev.target.closest('.emp-tarea');
    if (b && !b.disabled) palomear(b);
});

$('buscarProducto').addEventListener('input', () => {
    $('confirmar').hidden = true;
    pintarProductos();
});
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

cargar();
