// ================================================================
// Gestioninventario.js — Inventario y recetas
// /js/Inventario/Gestioninventario.js
//
// Cada sección se carga una vez y todo lo demás (buscar, filtrar,
// ordenar) se hace en memoria, para que la pantalla responda al
// instante en la tablet del mostrador. Los endpoints y los datos que
// se mandan son los mismos de siempre:
//   /admin/inventario/gestionar  (sp_gestion_inventario)
//   /admin/inventario/recetas    (sp_gestion_recetas)
// ================================================================

import { avisar, ocupar } from "../Comun/Avisos.js";

const URL_INV = "/admin/inventario/gestionar";
const URL_REC = "/admin/inventario/recetas";

// ── Utilidades ───────────────────────────────────────────────────

// Todo lo que viene de la base pasa por aquí antes de entrar al HTML.
const esc = (v) => String(v ?? "")
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&#39;");

const numero = (v) => Number(v) || 0;
const fmt = new Intl.NumberFormat("es-MX", { maximumFractionDigits: 3 });
const cantidad = (v, unidad) => `${fmt.format(numero(v))}${unidad ? " " + unidad : ""}`;

// Busca sin importar acentos ni mayúsculas: "azucar" encuentra "Azúcar".
const normal = (s) => String(s ?? "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().trim();

const $id = (id) => document.getElementById(id);

function api(type, url, data) {
    return new Promise((resolve, reject) => {
        $.ajax({ url, type, data, dataType: "json" }).done(resolve).fail(reject);
    });
}

// Mensaje del SP si lo hay (409 trae el motivo: "está en 2 recetas").
// 428 = caja sin abrir (AperturaCajaInterceptor).
function mensajeError(xhr, porDefecto) {
    const m = xhr && xhr.responseJSON && xhr.responseJSON.mensaje;
    if (m) return m;
    if (xhr && xhr.status === 428) return "Primero registra el fondo de caja del día.";
    if (xhr && xhr.status === 0)   return "Sin conexión con el servidor. Revisa el internet e intenta de nuevo.";
    return porDefecto;
}

// resultado 0 = el SP no hizo nada (p. ej. insumo repetido en la receta).
function respuestaOk(resp) {
    if (resp && resp.resultado === 0) {
        avisar(resp.mensaje || "No se realizó el cambio.", "advertencia");
        return false;
    }
    return true;
}

function filasEsqueleto(columnas, filas = 5) {
    let html = "";
    for (let i = 0; i < filas; i++) {
        html += `<tr class="esqueleto">${Array.from({ length: columnas }, (_, c) =>
            `<td><span style="width:${c === 0 ? 70 - i * 6 : 45 + ((i + c) % 3) * 15}%"></span></td>`).join("")}</tr>`;
    }
    return html;
}

function vacio(icono, texto, extra = "") {
    return `<div class="vacio"><i class="bi ${icono}" aria-hidden="true"></i><p>${esc(texto)}</p>${extra}</div>`;
}

function destellar(selector) {
    const el = document.querySelector(selector);
    if (!el) return;
    el.classList.remove("fila--actualizada");
    void el.offsetWidth;                       // reinicia la animación
    el.classList.add("fila--actualizada");
    el.scrollIntoView({ block: "nearest", behavior: "smooth" });
}

// ── Estado ───────────────────────────────────────────────────────
const estado = {
    insumos: [], categorias: [], unidades: [], desactivados: [],
    filtroEstado: "todos", filtroCat: "todas", busqueda: "",
    nivelesAnimados: false,
    recetas: { modo: "productos", productos: null, extras: null, sel: null, lineas: [], soloSin: false, busqueda: "", vista: "LLEVAR" },
    log: { filas: [], tipo: "todos", busqueda: "", cargado: false },
};

// Clasifica un insumo según su mínimo. "bajo" = ya cerca: queda menos
// de 1.5 veces el mínimo; todavía alcanza, pero conviene pedir.
function estadoDe(row) {
    const min = numero(row.stock_minimo);
    const st  = numero(row.stock_actual);
    if (min <= 0)        return "sin-minimo";
    if (st <= min)       return "surtir";
    if (st <= min * 1.5) return "bajo";
    return "ok";
}
const RANGO = { surtir: 0, bajo: 1, ok: 2, "sin-minimo": 3 };

// ── Modales y confirmación ──────────────────────────────────────
const modal = (id) => bootstrap.Modal.getOrCreateInstance($id(id), { backdrop: "static" });

function confirmar({ titulo, texto, accion, icono = "bi-archive", tono = "peligro" }) {
    return new Promise((resolve) => {
        $id("confirmarTitulo").textContent = titulo;
        $id("confirmarTexto").textContent  = texto;
        $id("confirmarIcono").innerHTML = `<i class="bi ${icono}" aria-hidden="true"></i>`;
        const btn = $id("confirmarAccion");
        btn.textContent = accion;
        btn.className = `btn-inv btn-inv--${tono}`;
        const m = modal("modalConfirmarInv");
        let aceptado = false;
        btn.onclick = () => { aceptado = true; m.hide(); };
        $id("modalConfirmarInv").addEventListener("hidden.bs.modal", () => resolve(aceptado), { once: true });
        m.show();
    });
}

// Foco al primer campo visible al abrir un modal (Enter guarda).
document.querySelectorAll(".modal").forEach((m) => {
    m.addEventListener("shown.bs.modal", () => {
        const campos = [...m.querySelectorAll("input:not([type=hidden]), select")];
        const campo = campos.find((c) => !c.disabled && c.offsetParent !== null);
        (campo || m.querySelector(".btn-inv--primario, .btn-inv--peligro"))?.focus();
    });
});

function marcarInvalido(el, invalido) {
    el.classList.toggle("is-invalid", invalido);
    return invalido;
}

// ================================================================
// PESTAÑAS
// ================================================================
const pestanas = [...document.querySelectorAll(".rincon-pestana")];

function abrirPestana(tab, enfocar = false) {
    pestanas.forEach((p) => {
        const activa = p.dataset.tab === tab;
        p.classList.toggle("active", activa);
        p.setAttribute("aria-selected", String(activa));
        p.tabIndex = activa ? 0 : -1;
        $id("tab-" + p.dataset.tab).hidden = !activa;
        if (activa && enfocar) p.focus();
    });
    history.replaceState(null, "", "#" + tab);

    if (tab === "recetas") cargarListaRecetas();
    if (tab === "log" && !estado.log.cargado) cargarLog();
}

pestanas.forEach((p, i) => {
    p.tabIndex = p.classList.contains("active") ? 0 : -1;
    p.addEventListener("click", () => abrirPestana(p.dataset.tab));
    p.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        const sig = pestanas[(i + (e.key === "ArrowRight" ? 1 : pestanas.length - 1)) % pestanas.length];
        abrirPestana(sig.dataset.tab, true);
    });
});

// ================================================================
// INSUMOS
// ================================================================
async function cargarInsumos() {
    if (!estado.insumos.length) $id("bodyInsumos").innerHTML = filasEsqueleto(4);
    try {
        estado.insumos = await api("GET", URL_INV, { tipoProceso: 1 }) || [];
        pintarInsumos();
        pintarResumen();
    } catch (xhr) {
        $id("bodyInsumos").innerHTML =
            `<tr><td colspan="4">${vacio("bi-exclamation-triangle", mensajeError(xhr, "No se pudieron cargar los insumos."),
                '<button class="btn-inv btn-inv--suave btn-inv--sm" data-reintentar>Intentar de nuevo</button>')}</td></tr>`;
        $id("heroResumen").textContent = "No se pudo leer el inventario.";
    }
}

function pintarResumen() {
    const conteo = { surtir: 0, bajo: 0 };
    estado.insumos.forEach((r) => { const e = estadoDe(r); if (e in conteo) conteo[e]++; });

    $id("numInsumos").textContent = estado.insumos.length || "";
    const alerta = $id("numPorSurtir");
    alerta.hidden = conteo.surtir === 0;
    alerta.textContent = conteo.surtir;
    $id("cntSurtir").textContent = conteo.surtir;
    $id("cntBajo").textContent = conteo.bajo;
    document.querySelector('#chipsEstado [data-estado="surtir"]').dataset.vacio = String(conteo.surtir === 0);
    document.querySelector('#chipsEstado [data-estado="bajo"]').dataset.vacio   = String(conteo.bajo === 0);

    const partes = [`<b>${estado.insumos.length}</b> insumos`];
    partes.push(conteo.surtir ? `<b class="resumen-alerta">${conteo.surtir} por surtir</b>` : "nada por surtir");
    if (conteo.bajo) partes.push(`${conteo.bajo} cerca del mínimo`);
    const p = estado.recetas.productos;
    if (p) partes.push(`${p.filter((x) => x.total > 0).length} de ${p.length} productos con receta`);
    $id("heroResumen").innerHTML = partes.join(" · ");
}

function pintarChipsCategoria() {
    const cats = [...new Set(estado.insumos.map((r) => r.categoria))].sort((a, b) => String(a).localeCompare(String(b), "es"));
    const cont = $id("chipsCategoria");
    if (cats.length < 2) { cont.innerHTML = ""; return; }
    if (estado.filtroCat !== "todas" && !cats.includes(estado.filtroCat)) estado.filtroCat = "todas";
    cont.innerHTML = ["todas", ...cats].map((c) =>
        `<button class="chip" data-cat="${esc(c)}" aria-pressed="${estado.filtroCat === c}">${c === "todas" ? "Todas las categorías" : esc(c)}</button>`
    ).join("");
}

function pintarInsumos() {
    pintarChipsCategoria();
    const q = normal(estado.busqueda);
    const filas = estado.insumos
        .map((r) => ({ r, e: estadoDe(r) }))
        .filter(({ r, e }) =>
            (estado.filtroEstado === "todos" || e === estado.filtroEstado) &&
            (estado.filtroCat === "todas" || r.categoria === estado.filtroCat) &&
            (!q || normal(r.n_nombre).includes(q) || normal(r.categoria).includes(q)))
        .sort((a, b) => RANGO[a.e] - RANGO[b.e] || String(a.r.n_nombre).localeCompare(String(b.r.n_nombre), "es"));

    const body = $id("bodyInsumos");
    if (!estado.insumos.length) {
        body.innerHTML = `<tr><td colspan="4">${vacio("bi-box-seam", "Todavía no hay insumos. Da de alta lo que compras para el negocio: café, leche, vasos…",
            '<button class="btn-inv btn-inv--primario btn-inv--sm" data-accion-vacio="nuevo">Agregar el primero</button>')}</td></tr>`;
        return;
    }
    if (!filas.length) {
        body.innerHTML = `<tr><td colspan="4">${vacio("bi-funnel", "Ningún insumo coincide con la búsqueda o el filtro.",
            '<button class="btn-inv btn-inv--suave btn-inv--sm" data-accion-vacio="limpiar">Quitar filtros</button>')}</td></tr>`;
        return;
    }

    // Las barras crecen desde cero solo la primera vez; al filtrar ya no.
    const animar = !estado.nivelesAnimados;
    body.innerHTML = filas.map(({ r, e }, i) => filaInsumo(r, e, animar, i)).join("");

    if (animar) {
        estado.nivelesAnimados = true;
        requestAnimationFrame(() => requestAnimationFrame(() => {
            body.querySelectorAll(".nivel[data-nivel]").forEach((n) => n.style.setProperty("--nivel", n.dataset.nivel + "%"));
        }));
    }
}

const ETIQUETA_ESTADO = { surtir: "Por surtir", bajo: "Casi en el mínimo" };

function filaInsumo(r, e, animar, i) {
    const min    = numero(r.stock_minimo);
    const st     = numero(r.stock_actual);
    // La barra llena equivale a 3 veces el mínimo (o a lo que haya, si es más).
    const escala = Math.max(min * 3, st, 1);
    const nivel  = Math.min(100, (st / escala) * 100).toFixed(1);
    const marca  = ((min / escala) * 100).toFixed(1);
    const nombre = esc(r.n_nombre);
    const pill   = ETIQUETA_ESTADO[e] ? `<span class="estado-pill estado-pill--${e}">${ETIQUETA_ESTADO[e]}</span>` : "";
    const desc   = e === "sin-minimo"
        ? `${cantidad(st, r.abreviacion)}, sin mínimo configurado`
        : `${cantidad(st, r.abreviacion)} de un mínimo de ${cantidad(min, r.abreviacion)}`;

    return `<tr class="fila--entra ${e === "surtir" || e === "bajo" ? "fila--" + e : ""}" data-id="${esc(r.id_insumo)}" style="animation-delay:${Math.min(i, 12) * 25}ms">
        <td><span class="insumo-nombre">${nombre}</span><span class="insumo-cat">${esc(r.categoria)}</span></td>
        <td class="existencia">
            <div class="existencia__cifra"><b>${fmt.format(st)}</b><small>${esc(r.abreviacion)}</small>${pill}</div>
            <div class="nivel" data-estado="${e}" ${animar ? `data-nivel="${nivel}"` : ""}
                 style="--nivel:${animar ? 0 : nivel}%;--minimo:${marca}%" role="img" aria-label="${esc(desc)}">
                <span class="nivel__relleno"></span><span class="nivel__minimo"></span>
            </div>
        </td>
        <td class="col-min">${min > 0
            ? `<span class="minimo-txt">${cantidad(min, r.abreviacion)}</span>`
            : '<span class="minimo-txt minimo-txt--vacio">Sin mínimo</span>'}</td>
        <td><div class="acciones-fila">
            <button class="btn-ic btn-ic--entrada" data-acc="entrada" title="Registrar lo que llegó" aria-label="Registrar entrada de ${nombre}"><i class="bi bi-plus-lg" aria-hidden="true"></i> Entrada</button>
            <button class="btn-ic" data-acc="salida" title="Registrar merma o salida" aria-label="Registrar salida de ${nombre}"><i class="bi bi-dash-lg" aria-hidden="true"></i></button>
            <button class="btn-ic" data-acc="editar" title="Editar" aria-label="Editar ${nombre}"><i class="bi bi-pencil" aria-hidden="true"></i></button>
            <button class="btn-ic btn-ic--peligro" data-acc="desactivar" title="Desactivar" aria-label="Desactivar ${nombre}"><i class="bi bi-archive" aria-hidden="true"></i></button>
        </div></td>
    </tr>`;
}

function limpiarFiltrosInsumos() {
    estado.busqueda = ""; estado.filtroEstado = "todos"; estado.filtroCat = "todas";
    $id("buscarInsumo").value = "";
    document.querySelectorAll("#chipsEstado .chip").forEach((c) => c.setAttribute("aria-pressed", String(c.dataset.estado === "todos")));
    pintarInsumos();
}

$id("buscarInsumo").addEventListener("input", (e) => { estado.busqueda = e.target.value; pintarInsumos(); });
$id("chipsEstado").addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    estado.filtroEstado = chip.dataset.estado === estado.filtroEstado ? "todos" : chip.dataset.estado;
    document.querySelectorAll("#chipsEstado .chip").forEach((c) =>
        c.setAttribute("aria-pressed", String(c.dataset.estado === estado.filtroEstado)));
    pintarInsumos();
});
$id("chipsCategoria").addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    estado.filtroCat = chip.dataset.cat;
    pintarInsumos();
});

$id("bodyInsumos").addEventListener("click", (e) => {
    const vacioBtn = e.target.closest("[data-accion-vacio]");
    if (vacioBtn) {
        if (vacioBtn.dataset.accionVacio === "nuevo") abrirInsumo();
        else limpiarFiltrosInsumos();
        return;
    }
    if (e.target.closest("[data-reintentar]")) { cargarInsumos(); return; }

    const btn = e.target.closest("[data-acc]");
    if (!btn) return;
    const id = btn.closest("tr").dataset.id;
    const row = estado.insumos.find((r) => String(r.id_insumo) === id);
    if (!row) return;
    if (btn.dataset.acc === "entrada")    abrirMovimiento(row, "entrada");
    if (btn.dataset.acc === "salida")     abrirMovimiento(row, "salida");
    if (btn.dataset.acc === "editar")     abrirInsumo(row);
    if (btn.dataset.acc === "desactivar") desactivar(row);
});

// ── Alta / edición de insumo ─────────────────────────────────────
let insumoEditando = null;

function opciones(lista, valor, texto, seleccionado) {
    return '<option value="">Elige una opción</option>' + lista.map((x) =>
        `<option value="${esc(x[valor])}" ${String(x[valor]) === String(seleccionado ?? "") ? "selected" : ""}>${texto(x)}</option>`).join("");
}

function abrevDe(idUnidad) {
    const u = estado.unidades.find((x) => String(x.id) === String(idUnidad));
    return u ? u.abreviacion : "";
}

function actualizarSufijosInsumo() {
    const ab = abrevDe($id("insumoUnidad").value) || "—";
    document.querySelectorAll("#formInsumo .unidad-sufijo").forEach((s) => { s.textContent = ab; });
    if (insumoEditando) {
        $id("avisoCambioUnidad").hidden = String($id("insumoUnidad").value) === String(insumoEditando.id_unidad_medida);
    }
}

function abrirInsumo(row = null) {
    insumoEditando = row;
    const f = $id("formInsumo");
    f.reset();
    f.querySelectorAll(".is-invalid").forEach((x) => x.classList.remove("is-invalid"));
    $id("modalInsumoTitulo").textContent = row ? "Editar insumo" : "Nuevo insumo";
    $id("btnGuardarInsumo").textContent = row ? "Guardar cambios" : "Guardar insumo";
    $id("grupoStockInicial").hidden = !!row;
    $id("avisoCambioUnidad").hidden = true;
    $id("insumoCategoria").innerHTML = opciones(estado.categorias, "id", (x) => esc(x.nombre), row?.id_categoria_insumo);
    $id("insumoUnidad").innerHTML = opciones(estado.unidades, "id", (x) => `${esc(x.nombre)} (${esc(x.abreviacion)})`, row?.id_unidad_medida);
    $id("insumoId").value = row?.id_insumo ?? "";
    $id("insumoNombre").value = row?.n_nombre ?? "";
    $id("insumoStockMinimo").value = row ? numero(row.stock_minimo) : "";
    actualizarSufijosInsumo();
    modal("modalInsumo").show();
}

$id("btnNuevoInsumo").addEventListener("click", () => abrirInsumo());
$id("insumoUnidad").addEventListener("change", actualizarSufijosInsumo);

$id("formInsumo").addEventListener("submit", async (e) => {
    e.preventDefault();
    const nombre = $id("insumoNombre").value.trim();
    const cat    = $id("insumoCategoria").value;
    const uni    = $id("insumoUnidad").value;
    const iniTxt = $id("insumoStockInicial").value.trim();
    const minTxt = $id("insumoStockMinimo").value.trim();

    const malos = [
        marcarInvalido($id("insumoNombre"), !nombre),
        marcarInvalido($id("insumoCategoria"), !cat),
        marcarInvalido($id("insumoUnidad"), !uni),
        marcarInvalido($id("insumoStockInicial"), !insumoEditando && iniTxt !== "" && !(Number(iniTxt) >= 0)),
        marcarInvalido($id("insumoStockMinimo"), minTxt !== "" && !(Number(minTxt) >= 0)),
    ];
    if (malos.some(Boolean)) { avisar("Revisa los campos marcados en rojo.", "advertencia"); return; }

    const datos = insumoEditando
        ? { tipoProceso: 3, idInsumo: insumoEditando.id_insumo, nombre, idCategoria: cat, idUnidad: uni }
        : { tipoProceso: 2, nombre, idCategoria: cat, idUnidad: uni, stockInicial: numero(iniTxt) };
    // Mínimo vacío al editar: no se manda y el SP conserva el actual.
    if (minTxt !== "") datos.stockMinimo = numero(minTxt);
    else if (!insumoEditando) datos.stockMinimo = 0;

    const editando = insumoEditando;
    const liberar = ocupar($id("btnGuardarInsumo"), "Guardando…");
    try {
        const resp = await api("POST", URL_INV, datos);
        if (!respuestaOk(resp)) return;
        modal("modalInsumo").hide();
        avisar(editando ? `«${nombre}» actualizado.` : `«${nombre}» agregado al inventario.`, "exito");
        estado.log.cargado = false;
        await cargarInsumos();
        const fila = editando ?? estado.insumos.find((r) => r.n_nombre === nombre);
        if (fila) destellar(`#bodyInsumos tr[data-id="${fila.id_insumo}"]`);
    } catch (xhr) {
        avisar(mensajeError(xhr, "No se pudo guardar el insumo."), "error");
    } finally {
        liberar();
    }
});

// ── Entrada / salida ─────────────────────────────────────────────
let movimiento = null;   // { row, tipo }

function abrirMovimiento(row, tipo) {
    movimiento = { row, tipo };
    const entrada = tipo === "entrada";
    $id("formMovimiento").reset();
    $id("movCantidad").classList.remove("is-invalid");
    $id("modalMovTitulo").textContent = entrada ? "Registrar entrada" : "Registrar salida";
    $id("movCantidadLabel").textContent = entrada ? "Cantidad que llegó" : "Cantidad que sale";
    $id("movDescripcionLabel").textContent = entrada ? "Nota (opcional)" : "Motivo (opcional)";
    $id("movDescripcion").placeholder = entrada ? "Ej. Compra en Costco" : "Ej. Merma, se echó a perder";
    $id("btnGuardarMovimiento").textContent = entrada ? "Registrar entrada" : "Registrar salida";
    $id("btnGuardarMovimiento").className = `btn-inv ${entrada ? "btn-inv--exito" : "btn-inv--primario"}`;
    $id("movInsumoNombre").textContent = row.n_nombre;
    $id("movUnidad").textContent = row.abreviacion || "—";
    $id("movAntes").textContent = cantidad(row.stock_actual, row.abreviacion);
    actualizarCuenta();
    modal("modalMovimiento").show();
}

// "Hay → Quedará": la cuenta se ve antes de guardar.
function actualizarCuenta() {
    if (!movimiento) return;
    const { row, tipo } = movimiento;
    const c = numero($id("movCantidad").value);
    const despues = tipo === "entrada" ? numero(row.stock_actual) + c : numero(row.stock_actual) - c;
    const exceso = tipo === "salida" && despues < 0;
    $id("movDespues").textContent = c > 0 ? cantidad(Math.max(despues, 0), row.abreviacion) : "—";
    $id("movExceso").hidden = !exceso;
    $id("btnGuardarMovimiento").disabled = exceso;
    document.querySelector(".mov-cuenta").className =
        `mov-cuenta ${exceso ? "mov-cuenta--exceso" : c > 0 ? "mov-cuenta--" + tipo : ""}`;
}
$id("movCantidad").addEventListener("input", actualizarCuenta);

$id("formMovimiento").addEventListener("submit", async (e) => {
    e.preventDefault();
    const { row, tipo } = movimiento;
    const c = numero($id("movCantidad").value);
    if (marcarInvalido($id("movCantidad"), !(c > 0))) { avisar("Escribe una cantidad mayor a 0.", "advertencia"); return; }
    if (tipo === "salida" && c > numero(row.stock_actual)) return;

    const liberar = ocupar($id("btnGuardarMovimiento"), "Registrando…");
    try {
        const resp = await api("POST", URL_INV, {
            tipoProceso: tipo === "entrada" ? 5 : 11,
            idInsumo: row.id_insumo, cantidadEntrada: c,
            descripcion: $id("movDescripcion").value.trim(),
        });
        if (!respuestaOk(resp)) return;
        modal("modalMovimiento").hide();
        avisar(`${tipo === "entrada" ? "Entrada" : "Salida"} de ${cantidad(c, row.abreviacion)} de «${row.n_nombre}» registrada.`, "exito");
        estado.log.cargado = false;
        await cargarInsumos();
        destellar(`#bodyInsumos tr[data-id="${row.id_insumo}"]`);
    } catch (xhr) {
        avisar(mensajeError(xhr, "No se pudo registrar el movimiento."), "error");
    } finally {
        liberar();
        actualizarCuenta();
    }
});

// ── Desactivar / reactivar ───────────────────────────────────────
async function desactivar(row) {
    const ok = await confirmar({
        titulo: `¿Desactivar «${row.n_nombre}»?`,
        texto: "Deja de contar en el inventario. Lo puedes reactivar cuando quieras y su historial se conserva.",
        accion: "Desactivar",
    });
    if (!ok) return;
    try {
        const resp = await api("POST", URL_INV, { tipoProceso: 4, idInsumo: row.id_insumo });
        if (!respuestaOk(resp)) return;
        avisar(`«${row.n_nombre}» desactivado. Está en «Insumos desactivados».`, "exito");
        estado.log.cargado = false;
        await Promise.all([cargarInsumos(), cargarDesactivados()]);
    } catch (xhr) {
        // 409: está en alguna receta; el mensaje dice en cuántas.
        avisar(mensajeError(xhr, "No se pudo desactivar."), "error");
    }
}

async function cargarDesactivados() {
    try {
        estado.desactivados = await api("GET", URL_INV, { tipoProceso: 14 }) || [];
    } catch { estado.desactivados = []; }
    $id("panelDesactivados").hidden = estado.desactivados.length === 0;
    $id("numDesactivados").textContent = estado.desactivados.length || "";
    $id("bodyDesactivados").innerHTML = estado.desactivados.map((r) => `
        <li data-id="${esc(r.id_insumo)}">
            <span><b>${esc(r.n_nombre)}</b><br><small>${esc(r.categoria)} · quedaban ${cantidad(r.stock_actual, r.abreviacion)}</small></span>
            <button class="btn-inv btn-inv--suave btn-inv--sm" data-reactivar><i class="bi bi-arrow-counterclockwise" aria-hidden="true"></i> Reactivar</button>
        </li>`).join("");
}

$id("bodyDesactivados").addEventListener("click", async (e) => {
    const btn = e.target.closest("[data-reactivar]");
    if (!btn) return;
    const id = btn.closest("li").dataset.id;
    const row = estado.desactivados.find((r) => String(r.id_insumo) === id);
    const liberar = ocupar(btn, "Reactivando…");
    try {
        const resp = await api("POST", URL_INV, { tipoProceso: 12, idInsumo: id });
        if (!respuestaOk(resp)) { liberar(); return; }
        avisar(`«${row?.n_nombre ?? "Insumo"}» está de vuelta en el inventario.`, "exito");
        estado.log.cargado = false;
        await Promise.all([cargarInsumos(), cargarDesactivados()]);
        destellar(`#bodyInsumos tr[data-id="${id}"]`);
    } catch (xhr) {
        avisar(mensajeError(xhr, "No se pudo reactivar."), "error");
        liberar();
    }
});

// ── Categorías y unidades ────────────────────────────────────────
async function cargarCatalogos() {
    try {
        const [cats, unis] = await Promise.all([
            api("GET", URL_INV, { tipoProceso: 6 }),
            api("GET", URL_INV, { tipoProceso: 7 }),
        ]);
        estado.categorias = cats || [];
        // El proceso 7 trae la columna como n_abreviacion.
        estado.unidades = (unis || []).map((u) => ({ ...u, abreviacion: u.abreviacion ?? u.n_abreviacion ?? "" }));
    } catch (xhr) {
        avisar(mensajeError(xhr, "No se pudieron cargar categorías y unidades."), "error");
    }
    $id("bodyCategorias").innerHTML = estado.categorias.map((c) =>
        `<li><span>${esc(c.nombre)}${c.n_descripcion ? `<br><small>${esc(c.n_descripcion)}</small>` : ""}</span></li>`).join("")
        || "<li><small>Sin categorías todavía.</small></li>";
    $id("bodyUnidades").innerHTML = estado.unidades.map((u) =>
        `<li><span>${esc(u.nombre)}</span><span class="abrev">${esc(u.abreviacion)}</span></li>`).join("")
        || "<li><small>Sin unidades todavía.</small></li>";
}

let catalogoModo = "categoria";
function abrirCatalogo(modo) {
    catalogoModo = modo;
    $id("formCatalogo").reset();
    $id("formCatalogo").querySelectorAll(".is-invalid").forEach((x) => x.classList.remove("is-invalid"));
    const cat = modo === "categoria";
    $id("modalCatTitulo").textContent = cat ? "Nueva categoría" : "Nueva unidad";
    $id("btnGuardarCatalogo").textContent = cat ? "Crear categoría" : "Crear unidad";
    $id("catNombre").placeholder = cat ? "Ej. Lácteos" : "Ej. Mililitros";
    $id("catExtraLabel").textContent = cat ? "Descripción (opcional)" : "Abreviación";
    $id("catExtra").placeholder = cat ? "" : "Ej. ml";
    $id("catExtra").maxLength = cat ? 100 : 10;
    modal("modalCatalogo").show();
}
$id("btnNuevaCategoria").addEventListener("click", () => abrirCatalogo("categoria"));
$id("btnNuevaUnidad").addEventListener("click", () => abrirCatalogo("unidad"));

$id("formCatalogo").addEventListener("submit", async (e) => {
    e.preventDefault();
    const nombre = $id("catNombre").value.trim();
    const extra  = $id("catExtra").value.trim();
    const esCat  = catalogoModo === "categoria";
    const malos = [marcarInvalido($id("catNombre"), !nombre), marcarInvalido($id("catExtra"), !esCat && !extra)];
    if (malos.some(Boolean)) return;

    const liberar = ocupar($id("btnGuardarCatalogo"), "Guardando…");
    try {
        const resp = await api("POST", URL_INV, { tipoProceso: esCat ? 8 : 9, nombre, descripcion: extra });
        if (!respuestaOk(resp)) return;
        modal("modalCatalogo").hide();
        avisar(`${esCat ? "Categoría" : "Unidad"} «${nombre}» creada.`, "exito");
        await cargarCatalogos();
    } catch (xhr) {
        avisar(mensajeError(xhr, "No se pudo guardar."), "error");
    } finally {
        liberar();
    }
});

// ================================================================
// RECETAS
// ================================================================
const R = estado.recetas;
// productos: procesos 1-5 con idProductoInsumo.
// extras:    procesos 6-10 con idOpcionInsumo; idProducto lleva el id de la opción.
const MODO = {
    productos: { lista: 5, detalle: 1, alta: 2, editar: 3, quitar: 4,
                 campoLinea: "id_producto_insumo", param: "idProductoInsumo",
                 aItem: (x) => ({ id: x.id_producto, nombre: x.n_nombre_producto, grupo: x.categoria, total: numero(x.total_insumos_receta) }),
                 eyebrow: "Receta de", buscar: "Buscar producto", vacio: "Elige un producto para ver o armar su receta.",
                 avance: "productos con receta" },
    extras:    { lista: 10, detalle: 6, alta: 7, editar: 8, quitar: 9,
                 campoLinea: "id_opcion_insumo", param: "idOpcionInsumo",
                 aItem: (x) => ({ id: x.id_subcategoria_opcion, nombre: x.nombre_opcion, grupo: x.subcategoria, total: numero(x.total_insumos_receta) }),
                 eyebrow: "Lo que gasta el extra", buscar: "Buscar extra", vacio: "Elige un extra para ver lo que gasta.",
                 avance: "extras con receta" },
};

async function cargarListaRecetas(forzar = false) {
    const modo = R.modo;
    if (R[modo] && !forzar) { pintarListaRecetas(); return; }
    if (!R[modo]) $id("listaRecetas").innerHTML = `<li>${vacio("bi-hourglass-split", "Cargando…")}</li>`;
    try {
        const datos = await api("GET", URL_REC, { tipoProceso: MODO[modo].lista }) || [];
        R[modo] = datos.map(MODO[modo].aItem);
        if (modo === "productos") pintarResumen();
        if (R.modo === modo) pintarListaRecetas();
    } catch (xhr) {
        if (R.modo === modo) $id("listaRecetas").innerHTML = `<li>${vacio("bi-exclamation-triangle", mensajeError(xhr, "No se pudo cargar la lista."))}</li>`;
    }
}

function pintarAvance() {
    const lista = R[R.modo] || [];
    const con = lista.filter((x) => x.total > 0).length;
    $id("avanceNum").textContent = `${con} de ${lista.length}`;
    $id("avanceLabel").textContent = MODO[R.modo].avance;
    $id("avanceRelleno").style.setProperty("--avance", lista.length ? `${(con / lista.length) * 100}%` : "0%");
    $id("numRecetas").textContent = R.productos ? `${R.productos.filter((x) => x.total > 0).length}/${R.productos.length}` : "";
}

function pintarListaRecetas() {
    pintarAvance();
    const lista = R[R.modo] || [];
    const q = normal(R.busqueda);
    const visibles = lista.filter((x) => (!R.soloSin || x.total === 0) && (!q || normal(x.nombre).includes(q) || normal(x.grupo).includes(q)));

    const ul = $id("listaRecetas");
    if (!lista.length) { ul.innerHTML = `<li>${vacio("bi-inbox", R.modo === "productos" ? "No hay productos activos en el catálogo." : "No hay extras en el catálogo.")}</li>`; return; }
    if (!visibles.length) {
        ul.innerHTML = `<li>${vacio(R.soloSin && !q ? "bi-check2-circle" : "bi-search",
            R.soloSin && !q ? "Todos tienen receta." : "Nada coincide con la búsqueda.")}</li>`;
        return;
    }
    let grupo = null;
    ul.innerHTML = visibles.map((x) => {
        const cab = x.grupo !== grupo ? `<li class="lista-grupo" aria-hidden="true">${esc(x.grupo)}</li>` : "";
        grupo = x.grupo;
        const actual = R.sel && R.sel.id === x.id;
        return `${cab}<li><button class="lista-item" data-id="${esc(x.id)}" ${actual ? 'aria-current="true"' : ""}>
            <span class="lista-item__nombre">${esc(x.nombre)}</span>
            <span class="cuenta ${x.total ? "" : "cuenta--cero"}" title="${x.total ? x.total + " insumos" : "Sin receta"}">${x.total || "Sin receta"}</span>
        </button></li>`;
    }).join("");
}

$id("listaRecetas").addEventListener("click", (e) => {
    const b = e.target.closest(".lista-item");
    if (!b) return;
    const item = (R[R.modo] || []).find((x) => String(x.id) === b.dataset.id);
    if (!item) return;
    R.sel = item;
    R.lineas = [];
    document.querySelectorAll("#listaRecetas .lista-item").forEach((x) => x.removeAttribute("aria-current"));
    b.setAttribute("aria-current", "true");
    cargarDetalle();
    // En pantallas angostas la receta queda abajo: se lleva la vista ahí.
    if (window.matchMedia("(max-width: 991.98px)").matches) $id("detalleReceta").scrollIntoView({ behavior: "smooth", block: "start" });
});

$id("buscarReceta").addEventListener("input", (e) => { R.busqueda = e.target.value; pintarListaRecetas(); });
$id("chipSinReceta").addEventListener("click", (e) => {
    R.soloSin = !R.soloSin;
    e.currentTarget.setAttribute("aria-pressed", String(R.soloSin));
    pintarListaRecetas();
});

function detalleVacio() {
    const det = $id("detalleReceta");
    delete det.dataset.id;
    det.innerHTML = `<div class="detalle-vacio"><i class="bi bi-arrow-left-circle" aria-hidden="true"></i><p>${MODO[R.modo].vacio}</p></div>`;
}

document.querySelector(".inv-segmento").addEventListener("click", (e) => {
    const op = e.target.closest(".inv-segmento__op");
    if (!op || op.dataset.modo === R.modo) return;
    R.modo = op.dataset.modo;
    R.sel = null;
    R.lineas = [];
    document.querySelectorAll(".inv-segmento__op").forEach((b) => {
        const activo = b === op;
        b.classList.toggle("activo", activo);
        b.setAttribute("aria-pressed", String(activo));
    });
    $id("buscarReceta").placeholder = MODO[R.modo].buscar;
    detalleVacio();
    cargarListaRecetas();
});

async function cargarDetalle(destacar = null) {
    const sel = R.sel;
    const modo = R.modo;
    const det = $id("detalleReceta");
    if (det.dataset.id !== `${modo}:${sel.id}`) {
        det.innerHTML = `<div class="detalle-vacio">${vacio("bi-hourglass-split", "Cargando receta…")}</div>`;
    }
    try {
        const filas = await api("GET", URL_REC, { tipoProceso: MODO[modo].detalle, idProducto: sel.id }) || [];
        if (R.sel !== sel) return;     // ya eligió otro mientras cargaba
        R.lineas = filas;
        sel.total = filas.length;
        det.dataset.id = `${modo}:${sel.id}`;
        pintarDetalle();
        pintarListaRecetas();
        if (destacar) destellar(`#detalleReceta [data-linea="${destacar}"]`);
    } catch (xhr) {
        if (R.sel === sel) det.innerHTML = `<div class="detalle-vacio">${vacio("bi-exclamation-triangle", mensajeError(xhr, "No se pudo cargar la receta."))}</div>`;
    }
}

// Cuándo se descuenta cada línea (solo recetas de producto; los extras
// siempre descuentan). El tipo de consumo lo marca la orden.
const APLICA = {
    SIEMPRE: { corto: "Siempre",          largo: "Siempre" },
    LLEVAR:  { corto: "Solo para llevar", largo: "Solo para llevar",     icono: "bi-bag" },
    AQUI:    { corto: "Solo aquí",        largo: "Solo para comer aquí", icono: "bi-cup-hot" },
};
const VISTA = { LLEVAR: "para llevar", AQUI: "para comer aquí" };
const aplicaDe = (l) => (APLICA[String(l.n_aplica || "").toUpperCase()] ? String(l.n_aplica).toUpperCase() : "SIEMPRE");
const seDescuenta = (l, vista) => { const a = aplicaDe(l); return a === "SIEMPRE" || a === vista; };

// Cuántos se pueden preparar con lo que hay hoy, y qué insumo lo limita.
function alcance(lineas) {
    let minimo = Infinity, limita = null;
    lineas.forEach((l) => {
        const c = numero(l.cantidad_requerida);
        if (c <= 0) return;
        const alcanza = Math.floor(numero(l.stock_actual) / c);
        if (alcanza < minimo) { minimo = alcanza; limita = l; }
    });
    return limita ? { veces: minimo, limita } : null;
}

function pintarDetalle() {
    const m = MODO[R.modo];
    const sel = R.sel;
    const lineas = R.lineas;
    const esProducto = R.modo === "productos";
    // Hay algo distinto entre llevar y aquí: se muestra el selector.
    const separa = esProducto && lineas.some((l) => aplicaDe(l) !== "SIEMPRE");
    const vista = R.vista;
    const activas = separa ? lineas.filter((l) => seDescuenta(l, vista)) : lineas;

    let banner = "";
    const a = alcance(activas);
    if (a) {
        const tono = a.veces === 0 ? "surtir" : a.veces < 10 ? "bajo" : "";
        const icono = a.veces === 0 ? "bi-exclamation-octagon" : "bi-cup-hot";
        const caso = separa ? ` ${VISTA[vista]}` : "";
        banner = `<div class="alcanza ${tono ? "alcanza--" + tono : ""}">
            <i class="bi ${icono}" aria-hidden="true"></i>
            <div>${a.veces === 0
                ? `<b>No alcanza para ninguno${caso}</b><small>Falta ${esc(a.limita.insumo)}: hay ${cantidad(a.limita.stock_actual, a.limita.abreviacion)}.</small>`
                : `Con lo que hay hoy alcanza para <b>${fmt.format(a.veces)}</b>${caso}${activas.length > 1 ? `<small>Lo primero que se acaba: ${esc(a.limita.insumo)}.</small>` : ""}`}
            </div></div>`;
    } else if (separa) {
        banner = `<div class="alcanza"><i class="bi bi-check2-circle" aria-hidden="true"></i>
            <div>${esc(VISTA[vista][0].toUpperCase() + VISTA[vista].slice(1))} no se descuenta nada del inventario.</div></div>`;
    }

    const selector = separa
        ? `<div class="vista-consumo">
                <span class="vista-consumo__txt" id="vistaConsumoTxt">Ver lo que se descuenta</span>
                <div class="inv-segmento inv-segmento--sm" role="group" aria-labelledby="vistaConsumoTxt">
                    ${["LLEVAR", "AQUI"].map((v) => `<button type="button" class="inv-segmento__op ${v === vista ? "activo" : ""}" data-vista="${v}" aria-pressed="${v === vista}">
                        <i class="bi ${APLICA[v].icono}" aria-hidden="true"></i> ${v === "LLEVAR" ? "Para llevar" : "Para comer aquí"}</button>`).join("")}
                </div>
            </div>`
        : (esProducto && lineas.length
            ? `<p class="pista-consumo"><i class="bi bi-info-circle" aria-hidden="true"></i>
                Todo se descuenta igual para llevar y para comer aquí. Si algo solo se usa para llevar (vaso, tapa, domo, bolsa), márcalo con el lápiz.</p>`
            : "");

    const cuerpo = lineas.length
        ? `<ul class="lineas">${lineas.map((l) => {
            const id = l[m.campoLinea];
            const corto = numero(l.stock_actual) < numero(l.cantidad_requerida);
            const ap = aplicaDe(l);
            const fuera = separa && !seDescuenta(l, vista);
            const etiqueta = esProducto && ap !== "SIEMPRE"
                ? `<span class="aplica aplica--${ap.toLowerCase()}"><i class="bi ${APLICA[ap].icono}" aria-hidden="true"></i>${APLICA[ap].corto}</span>`
                : "";
            return `<li class="linea ${fuera ? "linea--fuera" : ""}" data-linea="${esc(id)}">
                <span class="linea__nombre">${esc(l.insumo)} ${etiqueta}
                    <span class="linea__stock ${corto && !fuera ? "linea__stock--surtir" : ""}">${fuera
                        ? `No se descuenta ${VISTA[vista]}`
                        : `Hay ${cantidad(l.stock_actual, l.abreviacion)}`}</span></span>
                <span class="linea__cant">${fmt.format(numero(l.cantidad_requerida))}<small>${esc(l.abreviacion)}</small></span>
                <span class="acciones-fila">
                    <button class="btn-ic" data-linea-acc="editar" title="${esProducto ? "Cambiar cantidad o cuándo se descuenta" : "Cambiar cantidad"}" aria-label="Editar ${esc(l.insumo)}"><i class="bi bi-pencil" aria-hidden="true"></i></button>
                    <button class="btn-ic btn-ic--peligro" data-linea-acc="quitar" title="Quitar de la receta" aria-label="Quitar ${esc(l.insumo)}"><i class="bi bi-x-lg" aria-hidden="true"></i></button>
                </span>
            </li>`; }).join("")}</ul>`
        : vacio("bi-journal-plus",
            esProducto
                ? `${sel.nombre} todavía no tiene receta. Agrega lo que lleva cada uno: por ejemplo café, leche y el vaso.`
                : `${sel.nombre} todavía no gasta nada del inventario. Agrega lo que lleva cada vez que se pide.`,
            '<button class="btn-inv btn-inv--primario btn-inv--sm" data-agregar-linea>Agregar el primer insumo</button>');

    $id("detalleReceta").innerHTML = `
        <div class="detalle-head">
            <div><div class="detalle-eyebrow">${m.eyebrow}</div><h3 class="detalle-titulo">${esc(sel.nombre)}</h3></div>
            ${lineas.length ? '<button class="btn-inv btn-inv--primario btn-inv--sm" data-agregar-linea><i class="bi bi-plus-lg" aria-hidden="true"></i> Agregar insumo</button>' : ""}
        </div>
        ${selector}${banner}${cuerpo}`;
}

$id("detalleReceta").addEventListener("click", (e) => {
    if (e.target.closest("[data-agregar-linea]")) { abrirLinea(); return; }
    const v = e.target.closest("[data-vista]");
    if (v) { R.vista = v.dataset.vista; pintarDetalle(); return; }
    const btn = e.target.closest("[data-linea-acc]");
    if (!btn) return;
    const id = btn.closest("[data-linea]").dataset.linea;
    const linea = R.lineas.find((l) => String(l[MODO[R.modo].campoLinea]) === id);
    if (!linea) return;
    if (btn.dataset.lineaAcc === "editar") abrirLinea(linea);
    if (btn.dataset.lineaAcc === "quitar") quitarLinea(linea);
});

// ── Agregar / editar línea ───────────────────────────────────────
let lineaEditando = null;
let usoInsumo = null;          // { idInsumo, total } de sp_gestion_recetas 12

const insumoDeLinea = () => lineaEditando ? String(lineaEditando.id_insumo) : $id("lineaInsumo").value;
const aplicaElegida = () => document.querySelector('input[name="lineaAplica"]:checked')?.value || "SIEMPRE";

function actualizarSufijoLinea() {
    const ins = lineaEditando ?? estado.insumos.find((r) => String(r.id_insumo) === $id("lineaInsumo").value);
    $id("lineaUnidad").textContent = ins?.abreviacion || "—";
    $id("lineaAyuda").textContent = ins
        ? `Va en ${ins.abreviacion || "la unidad del insumo"}. Ahora hay ${cantidad(ins.stock_actual, ins.abreviacion)}.`
        : "La cantidad va en la unidad del insumo.";
}

// Otras líneas del mismo insumo en esta receta (aquí y llevar por separado).
function otrasLineas(idInsumo) {
    return R.lineas.filter((l) => String(l.id_insumo) === String(idInsumo)
        && (!lineaEditando || l[MODO[R.modo].campoLinea] !== lineaEditando[MODO[R.modo].campoLinea]));
}

// Opciones que no chocan con otra línea del mismo insumo.
function ajustarOpcionesAplica() {
    const otras = otrasLineas(insumoDeLinea()).map(aplicaDe);
    document.querySelectorAll('input[name="lineaAplica"]').forEach((r) => {
        const choca = otras.length > 0 && (r.value === "SIEMPRE" || otras.includes(r.value));
        r.disabled = choca;
        r.closest(".aplica-op").classList.toggle("aplica-op--bloqueada", choca);
    });
    const marcada = document.querySelector('input[name="lineaAplica"]:checked');
    if (!marcada || marcada.disabled) {
        const libre = document.querySelector('input[name="lineaAplica"]:not(:disabled)');
        if (libre) libre.checked = true;
    }
    $id("lineaAplicaAyuda").textContent = otras.length
        ? `Ya está en esta receta como «${APLICA[otras[0]].largo.toLowerCase()}». Aquí va la cantidad para el otro caso.`
        : "Para llevar o para comer aquí lo marca la orden al tomarla.";
    actualizarTodas();
}

// "Usar lo mismo en las otras N recetas que llevan ...".
function actualizarTodas() {
    const grupo = $id("grupoLineaTodas");
    const idInsumo = insumoDeLinea();
    const yaAqui = lineaEditando ? 1 : 0;
    const otras = usoInsumo && usoInsumo.idInsumo === idInsumo ? usoInsumo.total - yaAqui : 0;
    const separado = otrasLineas(idInsumo).length > 0;
    grupo.hidden = R.modo !== "productos" || otras < 1 || separado;
    if (grupo.hidden) { $id("lineaTodas").checked = false; return; }
    const ins = lineaEditando?.insumo ?? estado.insumos.find((r) => String(r.id_insumo) === idInsumo)?.n_nombre ?? "este insumo";
    $id("lineaTodasLabel").innerHTML = `Usar «${esc(APLICA[aplicaElegida()].largo.toLowerCase())}» también en ${otras === 1 ? "la otra receta que lleva" : `las otras <b>${otras}</b> recetas que llevan`} ${esc(ins)}`;
}

async function cargarUsoInsumo() {
    const idInsumo = insumoDeLinea();
    usoInsumo = null;
    actualizarTodas();
    if (!idInsumo || R.modo !== "productos") return;
    try {
        const filas = await api("GET", URL_REC, { tipoProceso: 12, idInsumo }) || [];
        if (insumoDeLinea() !== idInsumo) return;
        usoInsumo = { idInsumo, total: numero(filas[0]?.total) };
        actualizarTodas();
    } catch (_) { /* sin el dato solo no se ofrece el cambio masivo */ }
}

function abrirLinea(linea = null) {
    lineaEditando = linea;
    usoInsumo = null;
    const esProducto = R.modo === "productos";
    const f = $id("formLineaReceta");
    f.reset();
    f.querySelectorAll(".is-invalid").forEach((x) => x.classList.remove("is-invalid"));
    $id("modalLineaTitulo").textContent = linea ? (esProducto ? `Editar ${linea.insumo}` : "Cambiar cantidad") : "Agregar insumo";
    $id("btnGuardarLinea").textContent = linea ? "Guardar cambios" : "Agregar a la receta";
    $id("grupoLineaInsumo").hidden = !!linea;
    $id("grupoLineaAplica").hidden = !esProducto;
    $id("lineaPara").textContent = linea ? `${linea.insumo} en ${R.sel.nombre}` : `Para ${R.sel.nombre}`;
    $id("lineaCantidadLabel").textContent = esProducto ? "Cantidad por cada uno" : "Cantidad cada vez que se pide";

    if (!linea) {
        // Los que no están en la receta, más los que solo están para un
        // caso (aquí o llevar) y admiten el otro. Agrupados por categoría.
        const usados = {};
        R.lineas.forEach((l) => { (usados[l.id_insumo] ??= []).push(aplicaDe(l)); });
        const admite = (id) => {
            const u = usados[id];
            return !u || (esProducto && u.length === 1 && u[0] !== "SIEMPRE");
        };
        const disponibles = estado.insumos
            .filter((r) => admite(r.id_insumo))
            .sort((a, b) => String(a.categoria).localeCompare(String(b.categoria), "es") || String(a.n_nombre).localeCompare(String(b.n_nombre), "es"));
        let grupo = null, html = `<option value="">${disponibles.length ? "Elige un insumo" : "Ya están todos en la receta"}</option>`;
        disponibles.forEach((r) => {
            if (r.categoria !== grupo) { html += `${grupo !== null ? "</optgroup>" : ""}<optgroup label="${esc(r.categoria)}">`; grupo = r.categoria; }
            const parcial = usados[r.id_insumo] ? ` · ya está ${APLICA[usados[r.id_insumo][0]].corto.toLowerCase()}` : "";
            html += `<option value="${esc(r.id_insumo)}">${esc(r.n_nombre)} (${esc(r.abreviacion)})${esc(parcial)}</option>`;
        });
        $id("lineaInsumo").innerHTML = html + (grupo !== null ? "</optgroup>" : "");
    } else {
        $id("lineaCantidad").value = numero(linea.cantidad_requerida);
        const actual = f.querySelector(`input[name="lineaAplica"][value="${aplicaDe(linea)}"]`);
        if (actual) actual.checked = true;
    }
    actualizarSufijoLinea();
    ajustarOpcionesAplica();
    cargarUsoInsumo();
    modal("modalLineaReceta").show();
}
$id("lineaInsumo").addEventListener("change", () => { actualizarSufijoLinea(); ajustarOpcionesAplica(); cargarUsoInsumo(); });
$id("grupoLineaAplica").addEventListener("change", actualizarTodas);

$id("formLineaReceta").addEventListener("submit", async (e) => {
    e.preventDefault();
    const m = MODO[R.modo];
    const esProducto = R.modo === "productos";
    const c = numero($id("lineaCantidad").value);
    const idInsumo = $id("lineaInsumo").value;
    const malos = [
        !lineaEditando && marcarInvalido($id("lineaInsumo"), !idInsumo),
        marcarInvalido($id("lineaCantidad"), !(c > 0)),
    ];
    if (malos.some(Boolean)) { avisar(lineaEditando ? "Escribe una cantidad mayor a 0." : "Elige el insumo y escribe una cantidad mayor a 0.", "advertencia"); return; }

    const editando = lineaEditando;
    const aplica = esProducto ? aplicaElegida() : undefined;
    const enTodas = esProducto && !$id("grupoLineaTodas").hidden && $id("lineaTodas").checked;
    const datos = editando
        ? { tipoProceso: m.editar, [m.param]: editando[m.campoLinea], cantidadRequerida: c }
        : { tipoProceso: m.alta, idProducto: R.sel.id, idInsumo, cantidadRequerida: c };
    if (aplica) datos.aplica = aplica;

    const liberar = ocupar($id("btnGuardarLinea"), "Guardando…");
    try {
        const resp = await api("POST", URL_REC, datos);
        if (!respuestaOk(resp)) return;
        const nombreInsumo = editando?.insumo ?? estado.insumos.find((r) => String(r.id_insumo) === idInsumo)?.n_nombre ?? "Insumo";
        let aviso = editando ? `«${nombreInsumo}» actualizado en ${R.sel.nombre}.` : `«${nombreInsumo}» agregado a ${R.sel.nombre}.`;
        if (enTodas) {
            try {
                const masivo = await api("POST", URL_REC, { tipoProceso: 11, idInsumo: editando ? editando.id_insumo : idInsumo, aplica });
                if (masivo && masivo.resultado === 1) aviso = `«${nombreInsumo}»: ${APLICA[aplica].largo.toLowerCase()}. ${masivo.mensaje}`;
            } catch (xhr) {
                avisar(mensajeError(xhr, "Se guardó esta receta, pero no se pudo cambiar en las demás."), "advertencia");
            }
        }
        modal("modalLineaReceta").hide();
        avisar(aviso, "exito");
        // Si quedó algo "solo aquí" o "solo para llevar", se muestra ese caso.
        if (aplica && aplica !== "SIEMPRE") R.vista = aplica;
        await cargarDetalle(editando ? editando[m.campoLinea] : (resp && resp[m.campoLinea]) || null);
        if (!editando && !(resp && resp[m.campoLinea])) {
            const nueva = R.lineas.filter((l) => String(l.id_insumo) === idInsumo).pop();
            if (nueva) destellar(`#detalleReceta [data-linea="${nueva[m.campoLinea]}"]`);
        }
        if (esProducto) pintarResumen();
    } catch (xhr) {
        avisar(mensajeError(xhr, "No se pudo guardar la receta."), "error");
    } finally {
        liberar();
    }
});

async function quitarLinea(linea) {
    const m = MODO[R.modo];
    const ok = await confirmar({
        titulo: `¿Quitar «${linea.insumo}»?`,
        texto: `Ya no se descontará al vender ${R.sel.nombre}. Lo puedes volver a agregar después.`,
        accion: "Quitar de la receta",
        icono: "bi-x-lg",
    });
    if (!ok) return;
    try {
        const resp = await api("POST", URL_REC, { tipoProceso: m.quitar, [m.param]: linea[m.campoLinea] });
        if (!respuestaOk(resp)) return;
        avisar(`«${linea.insumo}» quitado de ${R.sel.nombre}.`, "exito");
        await cargarDetalle();
        if (R.modo === "productos") pintarResumen();
    } catch (xhr) {
        avisar(mensajeError(xhr, "No se pudo quitar."), "error");
    }
}

// ================================================================
// MOVIMIENTOS
// ================================================================
const L = estado.log;

function claseMovimiento(row) {
    const t = String(row.tipo_movimiento ?? "");
    if (t === "ERROR")      return { grupo: "error",   etiqueta: "Error",       css: "error",      icono: "bi-exclamation-octagon" };
    if (t === "DEVOLUCION") return { grupo: "venta",   etiqueta: "Devuelto",    css: "devolucion", icono: "bi-arrow-counterclockwise" };
    if (t === "SALIDA" && row.id_orden) return { grupo: "venta", etiqueta: "Venta", css: "venta",   icono: "bi-receipt" };
    if (t === "SALIDA")     return { grupo: "salida",  etiqueta: "Salida",      css: "salida",     icono: "bi-dash-circle" };
    if (t === "ENTRADA")    return { grupo: "entrada", etiqueta: "Entrada",     css: "entrada",    icono: "bi-plus-circle" };
    // El SP registra la reactivación como ALTA sin cambio de existencia.
    if (t === "ALTA")       return numero(row.diferencia)
        ? { grupo: "cambio", etiqueta: "Alta",       css: "entrada", icono: "bi-box-seam" }
        : { grupo: "cambio", etiqueta: "Reactivado", css: "entrada", icono: "bi-arrow-counterclockwise" };
    if (t === "BAJA")       return { grupo: "cambio",  etiqueta: "Desactivado", css: "baja",       icono: "bi-archive" };
    return { grupo: "cambio", etiqueta: t === "EDICION" ? "Edición" : t.charAt(0) + t.slice(1).toLowerCase(), css: "", icono: "bi-pencil" };
}

// "2026-12-02T00:26:24" o "2026-12-02 00:26:24" → partes locales sin desfase de zona.
function partirFecha(s) {
    const m = String(s ?? "").match(/(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})/);
    if (!m) return null;
    return { dia: `${m[1]}-${m[2]}-${m[3]}`, hora: `${m[4]}:${m[5]}`, fecha: new Date(+m[1], +m[2] - 1, +m[3]) };
}

function etiquetaDia(f) {
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    const dias = Math.round((hoy - f.fecha) / 86400000);
    if (dias === 0) return "Hoy";
    if (dias === 1) return "Ayer";
    return f.fecha.toLocaleDateString("es-MX", { weekday: "long", day: "numeric", month: "long" });
}

async function cargarLog() {
    $id("bodyLog").innerHTML = filasEsqueleto(6, 6);
    try {
        L.filas = await api("GET", URL_INV, { tipoProceso: 10 }) || [];
        L.cargado = true;
        $id("chipErrores").hidden = !L.filas.some((r) => r.tipo_movimiento === "ERROR");
        pintarLog();
    } catch (xhr) {
        $id("bodyLog").innerHTML = `<tr><td colspan="6">${vacio("bi-exclamation-triangle", mensajeError(xhr, "No se pudieron cargar los movimientos."))}</td></tr>`;
    }
}

function pintarLog() {
    const q = normal(L.busqueda).replace(/^#/, "");
    const visibles = L.filas
        .map((r) => ({ r, c: claseMovimiento(r) }))
        .filter(({ r, c }) => (L.tipo === "todos" || c.grupo === L.tipo) &&
            (!q || normal(r.insumo).includes(q) || normal(r.n_descripcion).includes(q) || String(r.id_orden ?? "") === q));

    if (!visibles.length) {
        $id("bodyLog").innerHTML = `<tr><td colspan="6">${vacio("bi-clock-history", L.filas.length ? "Ningún movimiento coincide con el filtro." : "Aún no hay movimientos.")}</td></tr>`;
        return;
    }

    let dia = null;
    $id("bodyLog").innerHTML = visibles.map(({ r, c }, i) => {
        const f = partirFecha(r.t_fecha);
        const cab = f && f.dia !== dia ? `<tr class="fila-dia"><td colspan="6">${esc(etiquetaDia(f))}</td></tr>` : "";
        if (f) dia = f.dia;
        const dif = numero(r.diferencia);
        const u = r.unidad ? ` ${esc(r.unidad)}` : "";
        const difTxt = dif === 0 ? '<span class="dif dif--cero">—</span>'
            : `<span class="dif ${dif > 0 ? "dif--mas" : "dif--menos"}">${dif > 0 ? "+" : "−"}${fmt.format(Math.abs(dif))}${u}</span>`;
        // "Cierre orden #14" ya lo dicen la etiqueta Venta y el número de orden.
        const desc = r.id_orden && /^Cierre orden #\d+$/.test(r.n_descripcion ?? "") ? "" : (r.n_descripcion ?? "");
        const usuario = r.n_usuario && r.n_usuario !== "sistema" ? `<small class="d-block">${esc(r.n_usuario)}</small>` : "";
        return `${cab}<tr class="fila--entra ${c.grupo === "error" ? "fila-error" : ""}" style="animation-delay:${Math.min(i, 15) * 15}ms">
            <td class="hora">${esc(f ? f.hora : "—")}</td>
            <td>${r.insumo ? `<span class="insumo-nombre">${esc(r.insumo)}</span>` : '<span class="minimo-txt--vacio">—</span>'}</td>
            <td><span class="tipo tipo--${c.css}"><i class="bi ${c.icono}" aria-hidden="true"></i>${c.etiqueta}</span></td>
            <td class="num">${difTxt}</td>
            <td class="num">${r.insumo ? cantidad(r.cantidad_nueva, r.unidad) : "—"}</td>
            <td class="detalle-mov">${r.id_orden ? `<span class="orden">#${esc(r.id_orden)}</span>` : ""}${esc(desc)}${usuario}</td>
        </tr>`;
    }).join("");
}

$id("buscarLog").addEventListener("input", (e) => { L.busqueda = e.target.value; pintarLog(); });
$id("chipsTipo").addEventListener("click", (e) => {
    const chip = e.target.closest(".chip");
    if (!chip) return;
    L.tipo = chip.dataset.tipo;
    document.querySelectorAll("#chipsTipo .chip").forEach((c) => c.setAttribute("aria-pressed", String(c === chip)));
    pintarLog();
});
$id("btnRecargarLog").addEventListener("click", async (e) => {
    const liberar = ocupar(e.currentTarget, "Actualizando…");
    await cargarLog();
    liberar();
});

// ================================================================
// ARRANQUE
// ================================================================
(async function iniciar() {
    await Promise.all([cargarCatalogos(), cargarInsumos(), cargarDesactivados()]);
    cargarListaRecetas();        // para el avance de recetas en el resumen
    const inicial = location.hash.replace("#", "");
    if (["recetas", "log"].includes(inicial)) abrirPestana(inicial);
})();
