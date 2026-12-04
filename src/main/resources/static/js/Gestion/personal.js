// ================================================================
// Gestion/personal.js — Gestion → Personal
// El Rincon en las Arboledas
//
// Cuatro pestañas sobre /admin/gestion/personal/**:
//   Semana     planner persona × dia, horario base y festivos
//   Tareas     alta/edicion con repeticion y el avance del dia
//   Producto   que se puede tomar gratis y lo que se tomo
//   Checadas   bitacora, alta manual y anulacion
//
// Cada pestaña pide sus datos al abrirse y despues de cada cambio;
// nada se calcula aqui que la base ya sepa (dia de negocio, a quien
// le toca una tarea, si alguien ya tomo su producto).
// ================================================================

import { HOY, sumarDias, fmt, aFecha } from './comun.js';
import { crearAviso, cerrarDialogo, prepararDialogos, entrada, destellar, sinMovimiento } from './movimiento.js';

const $ = (id) => document.getElementById(id);
const API = '/admin/gestion/personal';

const DIAS_CORTOS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];
const DIAS_LARGOS = ['lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados', 'domingos'];

/** ['a','b','c'] → "a, b y c" */
function enLista(xs) {
    return xs.length <= 1 ? (xs[0] || '') : `${xs.slice(0, -1).join(', ')} y ${xs[xs.length - 1]}`;
}
const ESTADOS = {
    TRABAJA: 'Trabaja', DESCANSA: 'Descansa', FALTA: 'Falta',
    PERMISO: 'Permiso', VACACIONES: 'Vacaciones', FESTIVO: 'Festivo',
};
const REPITE = { UNA_VEZ: 'Una vez', DIARIA: 'Diario', DIAS: 'Días de la semana' };

const est = {
    semanaFecha: HOY,
    semana: null,             // { lunes, empleados, dias, festivos }
    empleados: [],
    tareas: [],
    catalogo: [],
    cambios: new Map(),       // id_producto → 1 permitido / 0 no
    tomadosSemana: [],
    lunesActual: lunesDe(HOY),
};

// ── Utilidades ──────────────────────────────────────────────────

function esc(v) {
    return String(v ?? '').replace(/[&<>"']/g, (c) => (
        { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function sinAcentos(t) {
    return String(t || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
}
function lunesDe(iso) {
    const dow = (aFecha(iso).getDay() + 6) % 7;   // 0 = lunes
    return sumarDias(iso, -dow);
}
/** "vie 4 dic" */
function fechaCorta(iso) {
    if (!iso) return '';
    const f = aFecha(iso);
    const dia = DIAS_CORTOS[(f.getDay() + 6) % 7].toLowerCase();
    const mes = new Intl.DateTimeFormat('es-MX', { month: 'short' }).format(f).replace('.', '');
    return `${dia} ${f.getDate()} ${mes}`;
}

const avisar = crearAviso($('aviso'));

/** Pinta una lista y, solo la primera vez, la hace entrar escalonada. */
const yaPintado = new Set();
function pintarEn(el, html) {
    el.innerHTML = html;
    if (!yaPintado.has(el.id)) { yaPintado.add(el.id); entrada(el); }
}

/** Corre fn con el boton en espera (sin doble clic). */
async function conEspera(boton, fn) {
    if (!boton) return fn();
    if (boton.disabled) return undefined;
    boton.disabled = true;
    boton.classList.add('is-esperando');
    try { return await fn(); } finally {
        boton.disabled = false;
        boton.classList.remove('is-esperando');
    }
}

async function pedir(url, opciones = {}) {
    const res = await fetch(url, {
        ...opciones,
        headers: { Accept: 'application/json', 'Content-Type': 'application/json' },
    });
    let cuerpo = null;
    try { cuerpo = await res.json(); } catch { /* no era JSON */ }
    if (!res.ok) throw new Error((cuerpo && cuerpo.mensaje) || `No se pudo completar (HTTP ${res.status}).`);
    return cuerpo;
}

const enviar = (url, metodo, datos) =>
    pedir(url, { method: metodo, body: datos === undefined ? undefined : JSON.stringify(datos) });

function opcionesEmpleados(select, { todos = null } = {}) {
    const previo = select.value;
    select.innerHTML = (todos ? `<option value="">${esc(todos)}</option>` : '') +
        est.empleados.map((e) => `<option value="${Number(e.id_usuario)}">${esc(e.n_empleado)}</option>`).join('');
    if ([...select.options].some((o) => o.value === previo)) select.value = previo;
}

// ── Dialogos ────────────────────────────────────────────────────

prepararDialogos('.per-dialogo');

/** Abre el dialogo de confirmacion. Resuelve con { nota } o null. */
function confirmar({ titulo, texto, boton = 'Confirmar', conNota = false }) {
    const dlg = $('dlgConfirmar');
    $('dlgConfirmarTitulo').textContent = titulo;
    $('dlgConfirmarTexto').textContent = texto;
    $('dlgConfirmarOk').textContent = boton;
    $('dlgConfirmarNotaCampo').hidden = !conNota;
    $('dlgConfirmarNota').value = '';

    return new Promise((resolver) => {
        const form = $('formConfirmar');
        const alEnviar = (ev) => {
            ev.preventDefault();
            const nota = $('dlgConfirmarNota').value.trim();
            if (conNota && !nota) { $('dlgConfirmarNota').focus(); return; }
            limpiar(); cerrarDialogo(dlg); resolver({ nota });
        };
        const alCerrar = () => { limpiar(); resolver(null); };
        function limpiar() {
            form.removeEventListener('submit', alEnviar);
            dlg.removeEventListener('close', alCerrar);
        }
        form.addEventListener('submit', alEnviar);
        dlg.addEventListener('close', alCerrar, { once: true });
        dlg.showModal();
        (conNota ? $('dlgConfirmarNota') : $('dlgConfirmarOk')).focus();
    });
}

// ── Pestañas ────────────────────────────────────────────────────

const CARGAS = {
    panelSemana: () => cargarSemana(),
    panelTareas: () => cargarTareas(),
    panelProducto: () => cargarProductos(),
    panelChecadas: () => cargarChecadas(),
};

const TABS = () => [...document.querySelectorAll('#pestanas [role="tab"]')];

$('pestanas').addEventListener('click', (ev) => {
    const tab = ev.target.closest('[role="tab"]');
    if (!tab || tab.classList.contains('is-activo')) return;
    mostrarPestana(tab.dataset.panel);
});

// Flechas, Inicio y Fin mueven entre pestañas (patron de tablist).
$('pestanas').addEventListener('keydown', (ev) => {
    const tabs = TABS();
    const i = tabs.indexOf(document.activeElement);
    if (i < 0) return;
    let j = null;
    if (ev.key === 'ArrowRight') j = (i + 1) % tabs.length;
    if (ev.key === 'ArrowLeft') j = (i - 1 + tabs.length) % tabs.length;
    if (ev.key === 'Home') j = 0;
    if (ev.key === 'End') j = tabs.length - 1;
    if (j === null) return;
    ev.preventDefault();
    tabs[j].focus();
    mostrarPestana(tabs[j].dataset.panel);
});

/** Lleva la pildora bajo la pestaña activa y la deja a la vista. */
function moverIndicador(animar = true) {
    const tab = document.querySelector('#pestanas .is-activo');
    const ind = $('tabIndicador');
    if (!tab) return;
    if (!animar) ind.style.transition = 'none';
    ind.style.width = `${tab.offsetWidth}px`;
    ind.style.transform = `translateX(${tab.offsetLeft}px)`;
    if (!animar) { void ind.offsetWidth; ind.style.transition = ''; }
    tab.scrollIntoView({ behavior: sinMovimiento() || !animar ? 'auto' : 'smooth', block: 'nearest', inline: 'nearest' });
}
window.addEventListener('resize', () => moverIndicador(false));
document.fonts && document.fonts.ready.then(() => moverIndicador(false));

function mostrarPestana(panel) {
    TABS().forEach((t) => {
        const activo = t.dataset.panel === panel;
        t.classList.toggle('is-activo', activo);
        t.setAttribute('aria-selected', String(activo));
        t.tabIndex = activo ? 0 : -1;
    });
    moverIndicador(yaPintado.size > 0);
    Object.keys(CARGAS).forEach((id) => {
        const el = $(id);
        const visible = id === panel;
        if (visible && el.hidden) {
            el.classList.remove('is-entrando');
            void el.offsetWidth;
            el.classList.add('is-entrando');
            el.addEventListener('animationend', () => el.classList.remove('is-entrando'), { once: true });
        }
        el.hidden = !visible;
    });
    const url = new URL(window.location.href);
    url.searchParams.set('ver', panel.replace('panel', '').toLowerCase());
    window.history.replaceState({}, '', url);
    CARGAS[panel]();
}

// ════════════════════════════════════════════════════════════════
// Semana
// ════════════════════════════════════════════════════════════════

let direccionSemana = null;          // 'va-adelante' | 'va-atras' al navegar
let celdaPorDestellar = null;        // { id, fecha } tras guardar un dia

async function cargarSemana() {
    try {
        est.semana = await pedir(`${API}/semana?fecha=${est.semanaFecha}`);
        est.empleados = est.semana.empleados || [];
        pintarSemana();
        if (est.semana.lunes === est.lunesActual) contarSinChecar();
    } catch (e) {
        avisar(`No se pudo cargar la semana. ${e.message}`, true);
    }
}

function pintarSemana() {
    const { lunes, dias, festivos } = est.semana;
    const fechas = Array.from({ length: 7 }, (_, i) => sumarDias(lunes, i));
    const festivo = Object.fromEntries((festivos || []).map((f) => [f.d_fecha, f.n_nombre]));

    $('semanaRango').textContent = `${fechaCorta(fechas[0])} – ${fechaCorta(fechas[6])}`;
    $('semanaHoy').disabled = lunes === est.lunesActual;

    $('plannerCabeza').innerHTML = `<tr><th scope="col"><span class="visually-hidden">Persona</span></th>${
        fechas.map((f, i) => `
        <th scope="col">
            <button type="button" class="per-dia-cabeza ${f === HOY ? 'is-hoy' : ''}" data-fecha="${f}"
                    aria-label="${esc(fmt.diaCompleto(f))}${festivo[f] ? `, festivo ${esc(festivo[f])}` : ''}. Marcar festivo">
                <b>${DIAS_CORTOS[i]}</b><small>${aFecha(f).getDate()}</small>
                ${festivo[f] ? `<span class="per-dia-cabeza__festivo">${esc(festivo[f])}</span>` : ''}
            </button>
        </th>`).join('')}</tr>`;

    const hayGente = est.empleados.length > 0;
    $('plannerVacio').hidden = hayGente;
    $('planner').hidden = !hayGente;
    if (!hayGente) { $('plannerCuerpo').innerHTML = ''; return; }

    const porPersona = new Map();
    (dias || []).forEach((d) => {
        if (!porPersona.has(d.id_usuario)) porPersona.set(d.id_usuario, []);
        porPersona.get(d.id_usuario).push(d);
    });

    const cuerpo = $('plannerCuerpo');
    cuerpo.classList.remove('va-adelante', 'va-atras');
    cuerpo.innerHTML = est.empleados.map((e) => {
        const filas = porPersona.get(e.id_usuario) || [];
        const base = e.n_dias_base
            ? String(e.n_dias_base).split(',').map((n) => DIAS_CORTOS[Number(n) - 1]).join(' ')
            : 'Sin horario';
        return `
        <tr>
            <th scope="row">
                <div class="per-persona">
                    <b>${esc(e.n_empleado)}</b>
                    <button type="button" class="per-enlace" data-base="${Number(e.id_usuario)}"
                            aria-label="Horario de ${esc(e.n_empleado)}: ${esc(base)}. Editar">${esc(base)}</button>
                </div>
            </th>
            ${filas.map(celda).join('')}
        </tr>`;
    }).join('');

    if (direccionSemana && !sinMovimiento()) {
        void cuerpo.offsetWidth;
        cuerpo.classList.add(direccionSemana);
    } else if (!yaPintado.has('plannerCuerpo')) {
        yaPintado.add('plannerCuerpo');
        entrada(cuerpo, 'tr');
    }
    direccionSemana = null;

    // En pantalla angosta, la semana se abre con el dia de hoy a la vista.
    const env = cuerpo.closest('.per-tabla-envoltura');
    const colHoy = $('plannerCabeza').querySelector('.per-dia-cabeza.is-hoy');
    if (env && env.scrollWidth > env.clientWidth) {
        const fija = $('plannerCabeza').querySelector('th').offsetWidth;
        env.scrollLeft = colHoy ? Math.max(0, colHoy.closest('th').offsetLeft - fija - 8) : 0;
    }

    if (celdaPorDestellar) {
        const { id, fecha } = celdaPorDestellar;
        destellar(cuerpo.querySelector(`.per-celda[data-id="${id}"][data-fecha="${fecha}"]`));
        celdaPorDestellar = null;
    }
}

/** Contador de la pestaña Semana: dias de esta semana sin checar. */
function contarSinChecar() {
    const n = (est.semana.dias || []).filter((d) =>
        Number(d.f_sin_checar) === 1 && d.d_fecha < HOY).length;
    ponerCuenta('cuentaSemana', n, false, `${n} día(s) sin checar esta semana`);
}

function ponerCuenta(id, n, neutra, titulo) {
    const el = $(id);
    el.hidden = !n;
    if (!n) return;
    if (el.textContent !== String(n)) {
        el.textContent = n;
        el.style.animation = 'none'; void el.offsetWidth; el.style.animation = '';
    }
    el.classList.toggle('is-neutra', neutra);
    el.title = titulo;
    el.setAttribute('aria-label', titulo);
    moverIndicador(false);
}

function celda(d) {
    const cambio = d.n_excepcion === 'TRABAJA' || d.n_excepcion === 'DESCANSA';
    const pasado = d.d_fecha < HOY;
    const sinChecar = Number(d.f_sin_checar) === 1;
    const nota = d.n_estado === 'FESTIVO' ? d.n_festivo : d.n_nota;

    let pie = '';
    if (d.h_entrada) pie = `<span class="per-celda__horas">${esc(d.h_entrada)} – ${esc(d.h_salida || '…')}</span>`;
    else if (sinChecar && pasado) pie = '<span class="per-celda__sin">No checó</span>';
    else if (sinChecar) pie = '<span class="per-celda__hoy">Aún no checa</span>';

    return `
    <td>
        <button type="button" class="per-celda ${cambio ? 'is-cambio' : ''} ${sinChecar && pasado ? 'is-sin-checar' : ''}"
                data-estado="${esc(d.n_estado)}" data-id="${Number(d.id_usuario)}" data-fecha="${esc(d.d_fecha)}">
            <span class="per-celda__estado">${esc(ESTADOS[d.n_estado] || d.n_estado)}</span>
            ${nota ? `<span class="per-celda__nota" title="${esc(nota)}">${esc(nota)}</span>` : ''}
            ${pie}
        </button>
    </td>`;
}

function buscarDia(idUsuario, fecha) {
    return (est.semana.dias || []).find((d) =>
        Number(d.id_usuario) === Number(idUsuario) && d.d_fecha === fecha);
}

// ── Dia de una persona ──────────────────────────────────────────
let diaAbierto = null;

$('plannerCuerpo').addEventListener('click', (ev) => {
    const base = ev.target.closest('[data-base]');
    if (base) { abrirBase(Number(base.dataset.base)); return; }

    const c = ev.target.closest('.per-celda');
    if (!c) return;
    const d = buscarDia(c.dataset.id, c.dataset.fecha);
    if (!d) return;
    diaAbierto = d;

    $('dlgDiaTitulo').textContent = `${d.n_empleado} · ${fmt.diaCompleto(d.d_fecha)}`;
    const normal = d.n_festivo ? 'festivo' : (Number(d.f_base) === 1 ? 'trabaja' : 'descansa');
    $('dlgDiaNormal').textContent = `Horario normal (${normal})`;
    $('dlgDiaBajada').textContent = d.h_entrada
        ? `Checó de ${d.h_entrada} a ${d.h_salida || '…'}.`
        : (d.d_fecha <= HOY && d.n_estado === 'TRABAJA' ? 'No tiene checadas ese día.' : '');

    const valor = d.n_excepcion || '';
    document.querySelectorAll('input[name="tipoDia"]').forEach((r) => { r.checked = r.value === valor; });
    // Sugerencia: si le tocaba y no checo, la opcion natural es Falta.
    if (!valor && Number(d.f_sin_checar) === 1 && d.d_fecha < HOY) {
        document.querySelector('input[name="tipoDia"][value="FALTA"]').checked = true;
    }
    $('dlgDiaNota').value = d.n_nota || '';
    $('dlgDia').showModal();
});

$('formDia').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!diaAbierto) return;
    const tipo = (document.querySelector('input[name="tipoDia"]:checked') || {}).value || '';
    const btn = $('dlgDiaGuardar');
    btn.disabled = true;
    try {
        const r = await enviar(`${API}/dia`, 'POST', {
            idUsuario: Number(diaAbierto.id_usuario),
            fecha: diaAbierto.d_fecha,
            tipo,
            nota: $('dlgDiaNota').value,
        });
        cerrarDialogo($('dlgDia'));
        avisar(r.mensaje);
        celdaPorDestellar = { id: Number(diaAbierto.id_usuario), fecha: diaAbierto.d_fecha };
        await cargarSemana();
    } catch (e) {
        avisar(e.message, true);
    } finally {
        btn.disabled = false;
    }
});

// ── Festivos ────────────────────────────────────────────────────
let festivoAbierto = null;

$('plannerCabeza').addEventListener('click', (ev) => {
    const b = ev.target.closest('.per-dia-cabeza');
    if (!b) return;
    festivoAbierto = b.dataset.fecha;
    const actual = (est.semana.festivos || []).find((f) => f.d_fecha === festivoAbierto);
    $('dlgFestivoTitulo').textContent = `Festivo · ${fmt.diaCompleto(festivoAbierto)}`;
    $('dlgFestivoNombre').value = actual ? actual.n_nombre : '';
    $('dlgFestivoQuitar').hidden = !actual;
    $('dlgFestivo').showModal();
    $('dlgFestivoNombre').focus();
});

$('formFestivo').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    await conEspera(ev.submitter, async () => { try {
        const r = await enviar(`${API}/festivo`, 'POST',
            { fecha: festivoAbierto, nombre: $('dlgFestivoNombre').value });
        cerrarDialogo($('dlgFestivo'));
        avisar(r.mensaje);
        await cargarSemana();
    } catch (e) { avisar(e.message, true); } });
});

$('dlgFestivoQuitar').addEventListener('click', async () => {
    try {
        const r = await enviar(`${API}/festivo/${festivoAbierto}`, 'DELETE');
        cerrarDialogo($('dlgFestivo'));
        avisar(r.mensaje);
        await cargarSemana();
    } catch (e) { avisar(e.message, true); }
});

// ── Horario base ────────────────────────────────────────────────
let baseAbierta = null;

$('dlgBaseDias').innerHTML = DIAS_CORTOS.map((d, i) =>
    `<label><input type="checkbox" value="${i + 1}"><span>${d}</span></label>`).join('');

function abrirBase(idUsuario) {
    const e = est.empleados.find((x) => Number(x.id_usuario) === idUsuario);
    if (!e) return;
    baseAbierta = idUsuario;
    const dias = String(e.n_dias_base || '').split(',').filter(Boolean);
    $('dlgBaseTitulo').textContent = `Horario de ${e.n_empleado}`;
    $('dlgBaseDias').querySelectorAll('input').forEach((c) => { c.checked = dias.includes(c.value); });
    $('dlgBase').showModal();
}

$('formBase').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const dias = [...$('dlgBaseDias').querySelectorAll('input:checked')].map((c) => Number(c.value));
    await conEspera(ev.submitter, async () => { try {
        const r = await enviar(`${API}/horario-base/${baseAbierta}`, 'POST', { dias });
        cerrarDialogo($('dlgBase'));
        avisar(r.mensaje);
        await cargarSemana();
    } catch (e) { avisar(e.message, true); } });
});

// ── Navegacion de semanas ───────────────────────────────────────
$('semanaAnterior').addEventListener('click', () => { direccionSemana = 'va-atras'; est.semanaFecha = sumarDias(est.semanaFecha, -7); cargarSemana(); });
$('semanaSiguiente').addEventListener('click', () => { direccionSemana = 'va-adelante'; est.semanaFecha = sumarDias(est.semanaFecha, 7); cargarSemana(); });
$('semanaHoy').addEventListener('click', () => {
    direccionSemana = lunesDe(est.semanaFecha) > est.lunesActual ? 'va-atras' : 'va-adelante';
    est.semanaFecha = HOY;
    cargarSemana();
});

// ════════════════════════════════════════════════════════════════
// Tareas
// ════════════════════════════════════════════════════════════════

$('tareaDias').innerHTML = DIAS_CORTOS.map((d, i) =>
    `<label><input type="checkbox" value="${i + 1}"><span>${d}</span></label>`).join('');
$('avanceFecha').value = HOY;

async function asegurarEmpleados() {
    if (!est.semana) {
        try {
            est.semana = await pedir(`${API}/semana?fecha=${est.semanaFecha}`);
            est.empleados = est.semana.empleados || [];
        } catch { /* se avisa al cargar la pestaña */ }
    }
}

async function cargarTareas() {
    await asegurarEmpleados();
    opcionesEmpleados($('tareaPara'), { todos: 'Todos los que trabajan ese día' });
    if (!$('tareaDesde').value) $('tareaDesde').value = HOY;
    actualizarFormTarea();
    try {
        const r = await pedir(`${API}/tareas?fecha=${$('avanceFecha').value || HOY}`);
        est.tareas = r.tareas || [];
        pintarTareas();
        pintarAvance(r.avance || []);
    } catch (e) {
        avisar(`No se pudieron cargar las tareas. ${e.message}`, true);
    }
}

function repiteElegido() {
    return (document.querySelector('input[name="repite"]:checked') || {}).value || 'DIARIA';
}

function hastaCalculado() {
    const desde = $('tareaDesde').value;
    if (repiteElegido() === 'UNA_VEZ' || !desde) return null;
    const v = $('tareaVigencia').value;
    if (v === 'N') {
        const n = Math.max(1, Math.min(365, parseInt($('tareaN').value, 10) || 1));
        return sumarDias(desde, n - 1);
    }
    if (v === 'HASTA') return $('tareaHasta').value || null;
    return null;
}

function actualizarFormTarea() {
    const repite = repiteElegido();
    const unaVez = repite === 'UNA_VEZ';
    $('tareaDiasCampo').hidden = repite !== 'DIAS';
    $('tareaVigenciaCampo').hidden = unaVez;
    $('tareaDesdeTexto').textContent = unaVez ? 'Fecha' : 'Desde';
    const v = $('tareaVigencia').value;
    $('tareaNCampo').hidden = unaVez || v !== 'N';
    $('tareaHastaCampo').hidden = unaVez || v !== 'HASTA';

    // Resumen en palabras de lo que se va a guardar
    const sel = $('tareaPara');
    const quien = sel.value ? `A ${sel.options[sel.selectedIndex].text}` : 'A quien trabaje ese día';
    const desde = $('tareaDesde').value;
    if (!desde) { $('tareaResumen').textContent = ''; return; }
    let txt;
    if (unaVez) {
        txt = `${quien}, solo el ${fmt.diaCompleto(desde)}.`;
    } else {
        let cuando = sel.value ? 'cada día que trabaje' : 'todos los días';
        if (repite === 'DIAS') {
            const dias = [...$('tareaDias').querySelectorAll('input:checked')].map((c) => DIAS_LARGOS[c.value - 1]);
            cuando = dias.length ? `los ${enLista(dias)}` : '(elige los días)';
        }
        const hasta = hastaCalculado();
        txt = `${quien}, ${cuando}, desde el ${fmt.fecha(desde)}${hasta ? ` hasta el ${fmt.fecha(hasta)}` : ', sin fecha final'}.`;
    }
    $('tareaResumen').textContent = txt;
}

['tareaPara', 'tareaDesde', 'tareaVigencia', 'tareaN', 'tareaHasta'].forEach((id) =>
    $(id).addEventListener('input', actualizarFormTarea));
$('tareaRepite').addEventListener('change', actualizarFormTarea);
$('tareaDias').addEventListener('change', actualizarFormTarea);
$('avanceFecha').addEventListener('change', cargarTareas);

function limpiarFormTarea() {
    $('tareaId').value = '';
    $('formTarea').reset();
    $('tareaDesde').value = HOY;
    $('formTareaTitulo').textContent = 'Nueva tarea';
    $('tareaGuardar').textContent = 'Agregar tarea';
    $('tareaCancelar').hidden = true;
    actualizarFormTarea();
}
$('tareaCancelar').addEventListener('click', limpiarFormTarea);

$('formTarea').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const titulo = $('tareaTitulo').value.trim();
    if (!titulo) { avisar('Escribe la tarea.', true); $('tareaTitulo').focus(); return; }

    const repite = repiteElegido();
    const datos = {
        idTarea: $('tareaId').value ? Number($('tareaId').value) : null,
        titulo,
        detalle: $('tareaDetalle').value,
        idUsuario: $('tareaPara').value ? Number($('tareaPara').value) : null,
        repite,
        dias: repite === 'DIAS'
            ? [...$('tareaDias').querySelectorAll('input:checked')].map((c) => Number(c.value))
            : null,
        desde: $('tareaDesde').value,
        hasta: hastaCalculado(),
    };
    const btn = $('tareaGuardar');
    btn.disabled = true;
    try {
        const r = await enviar(`${API}/tareas`, 'POST', datos);
        avisar(r.mensaje);
        limpiarFormTarea();
        await cargarTareas();
    } catch (e) {
        avisar(e.message, true);
    } finally {
        btn.disabled = false;
    }
});

function describirTarea(t) {
    const para = t.n_empleado || 'Todos';
    let cuando = REPITE[t.n_repite] || t.n_repite;
    if (t.n_repite === 'DIAS' && t.n_dias_semana) {
        cuando = `los ${enLista(String(t.n_dias_semana).split(',').map((n) => DIAS_LARGOS[Number(n) - 1]))}`;
    }
    if (t.n_repite === 'UNA_VEZ') return `${para} · ${fechaCorta(t.d_desde)}`;
    const vig = t.d_hasta ? `del ${fechaCorta(t.d_desde)} al ${fechaCorta(t.d_hasta)}` : `desde ${fechaCorta(t.d_desde)}`;
    return `${para} · ${cuando} · ${vig}`;
}

function pintarTareas() {
    pintarEn($('listaTareas'), est.tareas.length
        ? est.tareas.map((t) => `
            <li class="per-item ${Number(t.f_vencida) === 1 ? 'is-anulado' : ''}">
                <span class="per-item__texto">
                    <span class="per-item__titulo">${esc(t.n_titulo)}</span>
                    ${t.n_detalle ? `<span class="per-item__meta">${esc(t.n_detalle)}</span>` : ''}
                    <span class="per-item__meta">${esc(describirTarea(t))}${Number(t.f_vencida) === 1 ? ' · ya terminó' : ''}</span>
                </span>
                <span class="per-item__acciones">
                    <button type="button" class="per-mini" data-editar="${Number(t.id_tarea)}" aria-label="Editar ${esc(t.n_titulo)}"><i class="bi bi-pencil"></i></button>
                    <button type="button" class="per-mini per-mini--peligro" data-quitar="${Number(t.id_tarea)}" aria-label="Quitar ${esc(t.n_titulo)}"><i class="bi bi-trash3"></i></button>
                </span>
            </li>`).join('')
        : '<li><p class="mensaje-vacio">No hay tareas. Agrega la primera con el formulario.</p></li>');
}

$('listaTareas').addEventListener('click', async (ev) => {
    const ed = ev.target.closest('[data-editar]');
    const qu = ev.target.closest('[data-quitar]');
    if (ed) {
        const t = est.tareas.find((x) => Number(x.id_tarea) === Number(ed.dataset.editar));
        if (!t) return;
        $('tareaId').value = t.id_tarea;
        $('tareaTitulo').value = t.n_titulo || '';
        $('tareaDetalle').value = t.n_detalle || '';
        $('tareaPara').value = t.id_usuario ? String(t.id_usuario) : '';
        document.querySelectorAll('input[name="repite"]').forEach((r) => { r.checked = r.value === t.n_repite; });
        const dias = String(t.n_dias_semana || '').split(',');
        $('tareaDias').querySelectorAll('input').forEach((c) => { c.checked = dias.includes(c.value); });
        $('tareaDesde').value = t.d_desde;
        if (t.d_hasta && t.n_repite !== 'UNA_VEZ') {
            $('tareaVigencia').value = 'HASTA';
            $('tareaHasta').value = t.d_hasta;
        } else {
            $('tareaVigencia').value = 'SIN';
        }
        $('formTareaTitulo').textContent = 'Editar tarea';
        $('tareaGuardar').textContent = 'Guardar cambios';
        $('tareaCancelar').hidden = false;
        actualizarFormTarea();
        $('tareaTitulo').focus();
    }
    if (qu) {
        const t = est.tareas.find((x) => Number(x.id_tarea) === Number(qu.dataset.quitar));
        const ok = await confirmar({
            titulo: 'Quitar tarea',
            texto: `«${t ? t.n_titulo : ''}» ya no aparecerá a nadie. Lo que ya se palomeó se conserva.`,
            boton: 'Quitar',
        });
        if (!ok) return;
        try {
            const r = await enviar(`${API}/tareas/${qu.dataset.quitar}`, 'DELETE');
            avisar(r.mensaje);
            await cargarTareas();
        } catch (e) { avisar(e.message, true); }
    }
});

function pintarAvance(filas) {
    if ($('avanceFecha').value === HOY) {
        const pend = filas.filter((f) => Number(f.f_hecha) !== 1).length;
        ponerCuenta('cuentaTareas', pend, true, `${pend} pendiente(s) hoy`);
    }
    if (!filas.length) {
        $('avance').innerHTML = '<p class="mensaje-vacio">No hay tareas para ese día (o nadie trabaja).</p>';
        return;
    }
    const grupos = new Map();
    filas.forEach((f) => {
        if (!grupos.has(f.id_tarea)) grupos.set(f.id_tarea, { titulo: f.n_titulo, gente: [] });
        grupos.get(f.id_tarea).gente.push(f);
    });
    pintarEn($('avance'), [...grupos.values()].map((g) => {
        const hechas = g.gente.filter((p) => Number(p.f_hecha) === 1).length;
        return `
        <div class="per-avance-tarea">
            <p class="per-avance-tarea__titulo">${esc(g.titulo)} <span class="per-contador">${hechas} de ${g.gente.length}</span></p>
            <div class="per-avance-barra" aria-hidden="true"><span style="--avance:${Math.round((hechas / g.gente.length) * 100)}%"></span></div>
            <div class="per-avance-gente">
                ${g.gente.map((p) => `
                    <span class="per-persona-chip ${Number(p.f_hecha) === 1 ? 'is-hecha' : ''}">
                        <i class="bi ${Number(p.f_hecha) === 1 ? 'bi-check-circle-fill' : 'bi-circle'}" aria-hidden="true"></i>
                        ${esc(p.n_empleado)}${Number(p.f_hecha) === 1 ? ` · ${esc(p.h_hecha)}` : ''}
                    </span>`).join('')}
            </div>
        </div>`;
    }).join(''));
}

// ════════════════════════════════════════════════════════════════
// Producto gratis
// ════════════════════════════════════════════════════════════════

$('prodDesde').value = est.lunesActual;
$('prodHasta').value = HOY;

async function cargarProductos() {
    await asegurarEmpleados();
    opcionesEmpleados($('tomaPersona'));
    try {
        // Sin rango: catalogo y lo de la semana en curso.
        const base = await pedir(`${API}/productos`);
        est.catalogo = base.catalogo || [];
        est.tomadosSemana = (base.tomados || []).filter((t) => Number(t.f_activo) === 1);
        est.cambios.clear();
        pintarCategorias();
        pintarCatalogo();
        pintarEstadoSemana();
        pintarSelectProductos();
        await cargarBitacoraProd(base);
    } catch (e) {
        avisar(`No se pudieron cargar los productos. ${e.message}`, true);
    }
}

async function cargarBitacoraProd(base = null) {
    const desde = $('prodDesde').value || est.lunesActual;
    const hasta = $('prodHasta').value || HOY;
    let tomados;
    if (base && desde === base.desde && hasta === base.hasta) {
        tomados = base.tomados || [];
    } else {
        const r = await pedir(`${API}/productos?desde=${desde}&hasta=${hasta}`);
        tomados = r.tomados || [];
    }
    pintarEn($('bitacoraProd'), tomados.length
        ? tomados.map((t) => {
            const activo = Number(t.f_activo) === 1;
            return `
            <li class="per-item ${activo ? '' : 'is-anulado'}">
                <span class="per-item__texto">
                    <span class="per-item__titulo">${esc(t.n_empleado)} · ${esc(t.n_producto)}</span>
                    <span class="per-item__meta">${esc(fechaCorta(t.d_dia))} · ${esc(t.h_hora)} · registró ${esc(t.n_usuario_registra)}${
                        activo ? '' : ` · anulado por ${esc(t.n_usuario_anula)}`}</span>
                </span>
                ${activo ? `<span class="per-item__acciones">
                    <button type="button" class="per-mini per-mini--peligro" data-anular-toma="${Number(t.id_toma)}"
                            aria-label="Anular el ${esc(t.n_producto)} de ${esc(t.n_empleado)}"><i class="bi bi-x-lg"></i></button>
                </span>` : ''}
            </li>`;
        }).join('')
        : '<li><p class="mensaje-vacio">Nadie tomó su producto en esas fechas.</p></li>');
}

['prodDesde', 'prodHasta'].forEach((id) => $(id).addEventListener('change', () =>
    cargarBitacoraProd().catch((e) => avisar(e.message, true))));

function permitido(p) {
    const id = Number(p.id_producto);
    return est.cambios.has(id) ? est.cambios.get(id) : Number(p.f_permitido);
}

function pintarCategorias() {
    const sel = $('prodCategoria');
    const previo = sel.value;
    const cats = [...new Set(est.catalogo.map((p) => p.n_categoria))].sort((a, b) => a.localeCompare(b, 'es'));
    sel.innerHTML = '<option value="">Todas las categorías</option>' +
        cats.map((c) => `<option value="${esc(c)}">${esc(c)}</option>`).join('');
    if (cats.includes(previo)) sel.value = previo;
}

function productosVisibles() {
    const q = sinAcentos($('prodBuscar').value.trim());
    const cat = $('prodCategoria').value;
    const soloNo = $('prodSoloNo').checked;
    return est.catalogo.filter((p) =>
        (!q || sinAcentos(p.n_producto).includes(q)) &&
        (!cat || p.n_categoria === cat) &&
        (!soloNo || permitido(p) === 0));
}

function pintarCatalogo() {
    const lista = productosVisibles();
    const noPermitidos = est.catalogo.filter((p) => permitido(p) === 0).length;
    $('prodContador').textContent = `${est.catalogo.length - noPermitidos} permitidos · ${noPermitidos} no`;
    $('prodPendiente').hidden = est.cambios.size === 0;
    $('prodPendiente').textContent = est.cambios.size === 1 ? '1 cambio sin guardar' : `${est.cambios.size} cambios sin guardar`;
    $('prodGuardar').closest('.per-botones--pegado').classList.toggle('is-pendiente', est.cambios.size > 0);
    $('prodGuardar').disabled = est.cambios.size === 0;

    $('listaProductos').innerHTML = lista.length
        ? lista.map((p) => {
            const id = Number(p.id_producto);
            const si = permitido(p) === 1;
            return `
            <li>
                <label class="per-producto ${si ? '' : 'is-no'} ${est.cambios.has(id) ? 'is-cambiado' : ''}">
                    <input type="checkbox" data-id="${id}" ${si ? 'checked' : ''}>
                    <span class="per-producto__nombre">${esc(p.n_producto)}</span>
                    <span class="per-producto__cat">${esc(p.n_categoria)}</span>
                </label>
            </li>`;
        }).join('')
        : '<li><p class="mensaje-vacio">No hay productos con ese filtro.</p></li>';
}

function cambiar(p, valor) {
    const id = Number(p.id_producto);
    if (valor === Number(p.f_permitido)) est.cambios.delete(id);
    else est.cambios.set(id, valor);
}

$('listaProductos').addEventListener('change', (ev) => {
    const c = ev.target.closest('input[data-id]');
    if (!c) return;
    const p = est.catalogo.find((x) => Number(x.id_producto) === Number(c.dataset.id));
    if (p) cambiar(p, c.checked ? 1 : 0);
    pintarCatalogo();
});
$('prodTodos').addEventListener('click', () => { productosVisibles().forEach((p) => cambiar(p, 1)); pintarCatalogo(); });
$('prodNinguno').addEventListener('click', () => { productosVisibles().forEach((p) => cambiar(p, 0)); pintarCatalogo(); });
['prodBuscar', 'prodCategoria', 'prodSoloNo'].forEach((id) => $(id).addEventListener('input', pintarCatalogo));

$('prodGuardar').addEventListener('click', async () => {
    const excluidos = est.catalogo.filter((p) => permitido(p) === 0).map((p) => Number(p.id_producto));
    const btn = $('prodGuardar');
    btn.disabled = true;
    try {
        const r = await enviar(`${API}/productos/excluidos`, 'POST', { excluidos });
        avisar(r.mensaje);
        await cargarProductos();
    } catch (e) {
        avisar(e.message, true);
        btn.disabled = false;
    }
});

window.addEventListener('beforeunload', (ev) => {
    if (est.cambios.size > 0) { ev.preventDefault(); ev.returnValue = ''; }
});

function pintarEstadoSemana() {
    const fin = sumarDias(est.lunesActual, 6);
    $('semanaProdRango').textContent = `${fechaCorta(est.lunesActual)} – ${fechaCorta(fin)}`;
    if (!est.empleados.length) {
        $('estadoSemanaProd').innerHTML = '<li><p class="mensaje-vacio">Aún no hay empleados.</p></li>';
        return;
    }
    const tomaron = est.empleados.filter((e) =>
        est.tomadosSemana.some((x) => Number(x.id_usuario) === Number(e.id_usuario))).length;
    ponerCuenta('cuentaProducto', est.empleados.length ? `${tomaron}/${est.empleados.length}` : 0, true,
        `${tomaron} de ${est.empleados.length} ya tomaron su producto esta semana`);
    pintarEn($('estadoSemanaProd'), est.empleados.map((e) => {
        const t = est.tomadosSemana.find((x) => Number(x.id_usuario) === Number(e.id_usuario));
        return `
        <li class="per-item ${t ? '' : 'is-pendiente'}">
            <span class="per-item__texto">
                <span class="per-item__titulo">${esc(e.n_empleado)}</span>
                <span class="per-item__meta">${t
                    ? `Tomó ${esc(t.n_producto)} · ${esc(fechaCorta(t.d_dia))} a las ${esc(t.h_hora)}`
                    : 'Aún no lo toma'}</span>
            </span>
            ${t ? '<span class="pastilla pastilla--ok">Tomado</span>' : '<span class="pastilla pastilla--curso">Disponible</span>'}
        </li>`;
    }).join(''));
}

function pintarSelectProductos() {
    const sel = $('tomaProducto');
    sel.innerHTML = '<option value="">Elige…</option>' + est.catalogo
        .filter((p) => Number(p.f_permitido) === 1)
        .map((p) => `<option value="${Number(p.id_producto)}">${esc(p.n_producto)} · ${esc(p.n_categoria)}</option>`)
        .join('');
}

$('tomaRegistrar').addEventListener('click', async () => {
    const idUsuario = Number($('tomaPersona').value);
    const idProducto = Number($('tomaProducto').value);
    if (!idUsuario || !idProducto) { avisar('Elige la persona y el producto.', true); return; }
    const persona = $('tomaPersona').options[$('tomaPersona').selectedIndex].text;
    const producto = $('tomaProducto').options[$('tomaProducto').selectedIndex].text;
    const ok = await confirmar({
        titulo: 'Registrar producto',
        texto: `${persona} toma ${producto}. Cuenta como su producto de esta semana y descuenta inventario.`,
        boton: 'Registrar',
    });
    if (!ok) return;
    try {
        await enviar(`${API}/productos/tomar`, 'POST', { idUsuario, idProducto });
        avisar(`Registrado: ${persona} tomó ${producto.split(' · ')[0]}.`);
        await cargarProductos();
    } catch (e) { avisar(e.message, true); }
});

$('bitacoraProd').addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-anular-toma]');
    if (!b) return;
    const titulo = b.closest('.per-item').querySelector('.per-item__titulo').textContent;
    const ok = await confirmar({
        titulo: 'Anular producto',
        texto: `${titulo}: se devuelve lo que descontó del inventario y podrá tomar otro producto en esa semana.`,
        boton: 'Anular',
    });
    if (!ok) return;
    try {
        const r = await enviar(`${API}/productos/tomados/${b.dataset.anularToma}`, 'DELETE');
        avisar(r.mensaje);
        await cargarProductos();
    } catch (e) { avisar(e.message, true); }
});

// ════════════════════════════════════════════════════════════════
// Checadas
// ════════════════════════════════════════════════════════════════

$('checDesde').value = sumarDias(HOY, -6);
$('checHasta').value = HOY;

async function cargarChecadas() {
    await asegurarEmpleados();
    opcionesEmpleados($('checPersona'), { todos: 'Todas las personas' });
    const p = new URLSearchParams({ desde: $('checDesde').value || HOY, hasta: $('checHasta').value || HOY });
    if ($('checPersona').value) p.set('idUsuario', $('checPersona').value);
    try {
        const r = await pedir(`${API}/checadas?${p}`);
        pintarChecadas(r.checadas || []);
    } catch (e) {
        avisar(`No se pudieron cargar las checadas. ${e.message}`, true);
    }
}
['checDesde', 'checHasta', 'checPersona'].forEach((id) => $(id).addEventListener('change', cargarChecadas));

function pintarChecadas(filas) {
    pintarEn($('listaChecadas'), filas.length
        ? filas.map((c) => {
            const activa = Number(c.f_activo) === 1;
            const quien = c.n_origen === 'ADMIN' ? `${esc(c.n_usuario_registra)} (corrección)` : 'Desde su cuenta';
            return `
            <tr class="${activa ? '' : 'is-anulado'}">
                <td>${esc(fechaCorta(c.d_dia))}</td>
                <td>${esc(c.n_empleado)}</td>
                <td><span class="per-tabla__tipo"><i class="bi ${c.n_tipo === 'ENTRADA' ? 'bi-box-arrow-in-right' : 'bi-box-arrow-right'}" aria-hidden="true"></i>${c.n_tipo === 'ENTRADA' ? 'Entrada' : 'Salida'}</span></td>
                <td class="num">${esc(c.h_hora)}</td>
                <td>${quien}${activa ? '' : `<br><small>Anuló ${esc(c.n_usuario_anula)}</small>`}</td>
                <td>${esc(c.n_nota || '')}</td>
                <td>${activa ? `<button type="button" class="per-mini per-mini--peligro" data-anular-checada="${Number(c.id_checada)}"
                        aria-label="Anular la ${c.n_tipo === 'ENTRADA' ? 'entrada' : 'salida'} de ${esc(c.n_empleado)}"><i class="bi bi-x-lg"></i></button>` : ''}</td>
            </tr>`;
        }).join('')
        : '<tr><td colspan="7"><p class="mensaje-vacio">No hay checadas en esas fechas.</p></td></tr>');
}

$('listaChecadas').addEventListener('click', async (ev) => {
    const b = ev.target.closest('[data-anular-checada]');
    if (!b) return;
    const r0 = await confirmar({
        titulo: 'Anular checada',
        texto: 'Deja de contar, pero queda en la bitácora con tu nombre y el motivo.',
        boton: 'Anular',
        conNota: true,
    });
    if (!r0) return;
    try {
        const r = await enviar(`${API}/checadas/${b.dataset.anularChecada}/anular`, 'POST', { nota: r0.nota });
        avisar(r.mensaje);
        await cargarChecadas();
    } catch (e) { avisar(e.message, true); }
});

$('checadaNueva').addEventListener('click', () => {
    opcionesEmpleados($('dlgChecadaPersona'));
    if ($('checPersona').value) $('dlgChecadaPersona').value = $('checPersona').value;
    const ahora = new Date();
    const hh = String(ahora.getHours()).padStart(2, '0');
    const mm = String(ahora.getMinutes()).padStart(2, '0');
    $('dlgChecadaHora').value = `${HOY}T${hh}:${mm}`;
    $('dlgChecadaNota').value = '';
    $('dlgChecada').showModal();
});

$('formChecada').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const idUsuario = Number($('dlgChecadaPersona').value);
    const nota = $('dlgChecadaNota').value.trim();
    if (!idUsuario) { avisar('Elige a la persona.', true); return; }
    if (!nota) { $('dlgChecadaNota').focus(); return; }
    await conEspera(ev.submitter, async () => { try {
        const r = await enviar(`${API}/checadas`, 'POST', {
            idUsuario,
            tipo: (document.querySelector('input[name="tipoChecada"]:checked') || {}).value,
            hora: $('dlgChecadaHora').value,
            nota,
        });
        cerrarDialogo($('dlgChecada'));
        avisar(r.mensaje);
        await cargarChecadas();
    } catch (e) { avisar(e.message, true); } });
});

// ── Contadores de las pestañas ──────────────────────────────────
// Se piden al entrar para que se vea de un vistazo que hay pendiente
// sin abrir cada pestaña; despues cada pestaña los mantiene al dia.
async function cargarCuentas(panel) {
    try {
        await asegurarEmpleados();
        if (panel !== 'panelSemana' && est.semana && est.semana.lunes === est.lunesActual) contarSinChecar();
        if (panel !== 'panelTareas') {
            const r = await pedir(`${API}/tareas?fecha=${HOY}`);
            const pend = (r.avance || []).filter((f) => Number(f.f_hecha) !== 1).length;
            ponerCuenta('cuentaTareas', pend, true, `${pend} pendiente(s) hoy`);
        }
        if (panel !== 'panelProducto' && est.empleados.length) {
            const b = await pedir(`${API}/productos`);
            const tomaron = new Set((b.tomados || []).filter((t) => Number(t.f_activo) === 1).map((t) => Number(t.id_usuario)));
            const n = est.empleados.filter((e) => tomaron.has(Number(e.id_usuario))).length;
            ponerCuenta('cuentaProducto', `${n}/${est.empleados.length}`, true,
                `${n} de ${est.empleados.length} ya tomaron su producto esta semana`);
        }
    } catch { /* los contadores son ayuda, no bloquean nada */ }
}

// ── Arranque ────────────────────────────────────────────────────
{
    const ver = new URLSearchParams(window.location.search).get('ver');
    const panel = { tareas: 'panelTareas', producto: 'panelProducto', checadas: 'panelChecadas' }[ver] || 'panelSemana';
    moverIndicador(false);
    mostrarPestana(panel);
    cargarCuentas(panel);
}
