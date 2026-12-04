// ================================================================
// Gestion/movimiento.js — Movimiento compartido
// El Rincon en las Arboledas
//
// Lo usan Gestion → Personal y la pantalla del empleado para que
// las dos se sientan del mismo material: el aviso flotante, los
// dialogos que entran y salen, la entrada escalonada de una lista
// y el destello de lo que acaba de cambiar. Los estilos estan en
// gestion/nucleo.css (clases g-*).
// ================================================================

export const sinMovimiento = () =>
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/**
 * Devuelve avisar(texto, esError) atado a un elemento .g-aviso.
 * Un aviso nuevo reemplaza al anterior sin apilarse.
 */
export function crearAviso(el) {
    let timer = null;
    return function avisar(texto, esError = false) {
        const ms = esError ? 7000 : 4000;
        clearTimeout(timer);
        el.classList.remove('is-saliendo');
        el.classList.toggle('is-error', esError);
        el.style.setProperty('--aviso-ms', `${ms}ms`);
        el.innerHTML = '';
        const icono = document.createElement('i');
        icono.className = `bi ${esError ? 'bi-exclamation-circle-fill' : 'bi-check-circle-fill'}`;
        icono.setAttribute('aria-hidden', 'true');
        const span = document.createElement('span');
        span.textContent = texto;
        el.append(icono, span);
        // Reinicia la animacion de entrada aunque ya estuviera visible.
        el.hidden = true;
        void el.offsetWidth;
        el.hidden = false;
        timer = setTimeout(() => ocultar(el), ms);
    };
}

function ocultar(el) {
    if (sinMovimiento()) { el.hidden = true; return; }
    el.classList.add('is-saliendo');
    el.addEventListener('animationend', () => {
        el.hidden = true;
        el.classList.remove('is-saliendo');
    }, { once: true });
}

/** Cierra un <dialog> con su animacion de salida. */
export function cerrarDialogo(dlg, valor) {
    if (!dlg.open) return;
    if (sinMovimiento() || dlg.classList.contains('is-cerrando')) { dlg.close(valor); return; }
    dlg.classList.add('is-cerrando');
    const fin = () => {
        dlg.classList.remove('is-cerrando');
        dlg.close(valor);
    };
    dlg.addEventListener('animationend', fin, { once: true });
    setTimeout(() => { if (dlg.open && dlg.classList.contains('is-cerrando')) fin(); }, 400);
}

/**
 * Prepara los dialogos de una pagina: Escape y los botones
 * [data-cerrar] cierran con animacion; un clic en el velo tambien.
 */
export function prepararDialogos(selector) {
    document.querySelectorAll(selector).forEach((dlg) => {
        dlg.classList.add('g-dialogo');
        dlg.addEventListener('cancel', (ev) => { ev.preventDefault(); cerrarDialogo(dlg); });
        dlg.addEventListener('click', (ev) => {
            if (ev.target === dlg) cerrarDialogo(dlg);     // clic fuera del cuerpo
        });
        dlg.querySelectorAll('[data-cerrar]').forEach((b) =>
            b.addEventListener('click', () => cerrarDialogo(dlg)));
    });
}

/**
 * Entrada escalonada de los hijos de un contenedor. Se quita la clase
 * al terminar para que un repintado posterior no vuelva a animar.
 */
export function entrada(contenedor, selector = ':scope > *') {
    if (!contenedor || sinMovimiento()) return;
    contenedor.querySelectorAll(selector).forEach((el, i) => {
        el.style.setProperty('--i', String(Math.min(i, 12)));
        el.classList.add('g-entra');
        el.addEventListener('animationend', () => {
            el.classList.remove('g-entra');
            el.style.removeProperty('--i');
        }, { once: true });
    });
}

/** Ilumina un instante lo que acaba de cambiar. */
export function destellar(el) {
    if (!el || sinMovimiento()) return;
    el.classList.remove('g-destello');
    void el.offsetWidth;
    el.classList.add('g-destello');
    el.addEventListener('animationend', () => el.classList.remove('g-destello'), { once: true });
}

/** Vibracion corta en el celular, si se puede. */
export function vibrar(ms = 18) {
    // Solo despues de que la persona ya toco la pantalla (si no, el
    // navegador lo bloquea y deja una advertencia en la consola).
    const activo = !navigator.userActivation || navigator.userActivation.hasBeenActive;
    try { if (navigator.vibrate && activo && !sinMovimiento()) navigator.vibrate(ms); } catch { /* no pasa nada */ }
}
