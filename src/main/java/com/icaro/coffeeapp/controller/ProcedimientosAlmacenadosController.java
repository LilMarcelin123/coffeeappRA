package com.icaro.coffeeapp.controller;

import java.io.IOException;
import java.io.OutputStream;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.math.BigDecimal;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseBody;

import com.icaro.coffeeapp.service.ExcelService;
import com.icaro.coffeeapp.service.ProcedimientosAlmacenados;
import com.fasterxml.jackson.databind.ObjectMapper;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import jakarta.servlet.http.HttpSession;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

@Controller
@Slf4j
public class ProcedimientosAlmacenadosController {
	
	@Autowired
	ObjectMapper objectMapper;
	
	@Autowired
	ProcedimientosAlmacenados procedimientosAlmacenados;
	
	@Autowired
	ExcelService excelService;

	@GetMapping("/procesoInicialOrden")
	public void procesoInicialOrden(HttpServletRequest request, HttpServletResponse response) throws IOException {

	    Integer tipoProceso = Integer.parseInt(request.getParameter("tipoProceso"));

	    Integer idOrden = procedimientosAlmacenados.spIniciaOrdenInt(tipoProceso);

	    response.setContentType("application/json");
	    response.setCharacterEncoding("UTF-8");

	    try (OutputStream out = response.getOutputStream()) {
	        objectMapper.writeValue(out, 
	            Map.of("idOrden", idOrden)
	        );
	        out.flush();
	    }
	}
	
	
	@PostMapping("/admin/orden/agregarItem")
	@ResponseBody
	public Map<String, Object> agregarItem(
	        @RequestParam("idOrden") Integer idOrden,
	        @RequestParam("idProducto") Integer idProducto,
	        @RequestParam("cantidadProducto") Integer cantidadProducto,
	        @RequestParam("listaExtrasJson") String listaExtrasJson,
	        @RequestParam(value = "comentario", required = false) String comentario) {

	    Integer idItem = procedimientosAlmacenados.spAgregarItemConExtras(
	            idOrden, idProducto, cantidadProducto, listaExtrasJson, comentario
	    );

	    Map<String, Object> response = new HashMap<>();
	    response.put("idItem",  idItem);
	    response.put("mensaje", idItem != null ? "Item agregado correctamente" : "Error al agregar item");
	    return response;
	}
	
	
	

	@PostMapping("/admin/orden/gestionar")
	@ResponseBody
	public Map<String, Object> gestionarOrden(
	        @RequestParam("idOrden") Integer idOrden,
	        @RequestParam("tipoProceso") Integer tipoProceso,
	        @RequestParam(value = "idRol", required = false) Integer idRol,
	        @RequestParam(value = "pTipoPago", required = false) Integer pTipoPago
	) {
	    Integer filas = procedimientosAlmacenados.spGestionarOrden(idOrden, tipoProceso, idRol, pTipoPago);

	    Map<String, Object> response = new HashMap<>();
	    boolean ok = filas != null && filas >= 0;
	    response.put("ok", ok);
	    response.put("filas", filas);
	    response.put("idOrden", idOrden);
	    response.put("tipoProceso", tipoProceso);
	    response.put("pTipoPago", pTipoPago);

	    if (!ok) {
	        throw new org.springframework.web.server.ResponseStatusException(
	                org.springframework.http.HttpStatus.INTERNAL_SERVER_ERROR,
	                "spGestionarOrden fallo para orden " + idOrden + " (tipoProceso " + tipoProceso + ")");
	    }
	    return response;
	}


	
	@GetMapping("/admin/orden/resumen")
	@ResponseBody
	public List<Map<String, Object>> resumenOrden(@RequestParam("idOrden") Integer idOrden) {
	    return procedimientosAlmacenados.spResumenOrden(idOrden);
	}
	
	
	// ── Guardar nombre del cliente en la orden ────────────────────
	@PostMapping("/admin/orden/nombreCliente")
	@ResponseBody
	public ResponseEntity<Map<String, Object>> guardarNombreCliente(
	        @RequestParam("idOrden")       Integer idOrden,
	        @RequestParam(value = "nombreCliente", required = false) String nombreCliente) {

	    procedimientosAlmacenados.spGuardarNombreCliente(idOrden, nombreCliente);
	    return ResponseEntity.ok(Map.of("ok", true));
	}
	
	

	@GetMapping("/admin/orden/pendientes")
	@ResponseBody
	public List<Map<String, Object>> getOrdenesPendientes() {
	    // Para listar pendientes no se necesita pTipoPago
	    List<Map<String, Object>> pendientes =
	            procedimientosAlmacenados.spGestionarOrdenSelect(null, 4, null, null);

	    // El SP no devuelve n_tipo_consumo: se agrega aqui para que
	    // Administracion y Cocina muestren exactamente el mismo dato.
	    procedimientosAlmacenados.inyectarTipoConsumo(pendientes);
	    return pendientes;
	}


	// ── Tipo de consumo de la orden (AQUI | LLEVAR) ───────────────
	@PostMapping("/admin/orden/tipoConsumo")
	@ResponseBody
	public ResponseEntity<Map<String, Object>> guardarTipoConsumo(
	        @RequestParam("idOrden")     Integer idOrden,
	        @RequestParam("tipoConsumo") String  tipoConsumo) {

	    boolean ok = procedimientosAlmacenados.guardarTipoConsumo(idOrden, tipoConsumo);
	    if (!ok) {
	        return ResponseEntity.badRequest().body(Map.of(
	                "ok", false,
	                "mensaje", "Tipo de consumo invalido. Usa AQUI o LLEVAR."));
	    }
	    return ResponseEntity.ok(Map.of("ok", true, "tipoConsumo", tipoConsumo.trim().toUpperCase()));
	}

	@GetMapping("/admin/orden/tipoConsumo")
	@ResponseBody
	public Map<String, Object> obtenerTipoConsumo(@RequestParam("idOrden") Integer idOrden) {
	    Map<String, Object> r = new HashMap<>();
	    r.put("ok", true);
	    r.put("tipoConsumo", procedimientosAlmacenados.obtenerTipoConsumo(idOrden));
	    return r;
	}
	
	
	@PostMapping("/admin/orden/eliminarItem")
	@ResponseBody
	public Map<String, Object> eliminarItem(
	        @RequestParam("idOrdenItem") Integer idOrdenItem) {

	    Integer filas = procedimientosAlmacenados.spEliminarItem(idOrdenItem);

	    Map<String, Object> response = new HashMap<>();
	    response.put("filas", filas);
	    response.put("idOrdenItem", idOrdenItem);
	    return response;
	}
	
	
	
	@GetMapping("/admin/catalogo/vistaRoles")
	@ResponseBody
	public List<Map<String, Object>> vistaRoles() {
	    return procedimientosAlmacenados.obtenerRoles();
	}

	@PostMapping("/admin/catalogo/gestionar")
	@ResponseBody
	public Map<String, Object> gestionarCatalogo(
	        @RequestParam Integer tipoProceso,
	        @RequestParam(required = false) String nombre,
	        @RequestParam(required = false) Double precio,
	        @RequestParam(required = false) String descripcion,
	        @RequestParam(required = false) Integer rol,
	        @RequestParam(required = false) Integer id
	) {
	    java.math.BigDecimal bdPrecio = (precio == null) ? null : java.math.BigDecimal.valueOf(precio);

	    int filas = procedimientosAlmacenados.spGestionCatalogo(
	            tipoProceso,
	            nombre,
	            bdPrecio,
	            descripcion,
	            rol,
	            id
	    );

	    return Map.of(
	            "ok", filas != -1,
	            "filas", filas,
	            "tipoProceso", tipoProceso,
	            "id", id == null ? 0 : id
	    );
	}

	@GetMapping("/admin/catalogo/vista")
	@ResponseBody
	public List<Map<String, Object>> obtenerVistaCatalogo(
	        @RequestParam("tipoProceso") Integer tipoProceso
	) {
	    return procedimientosAlmacenados.spVistaCatalogos(tipoProceso);
	}
	
	

	    @GetMapping("/admin/reportes")
	    public String vistaReportes(Model model, HttpSession session) {
	        model.addAttribute("nombreUsuario", session.getAttribute("nombreUsuario"));
	        model.addAttribute("nombreNegocio", session.getAttribute("nombreNegocio"));
	        return "admin/reportes";   // → templates/admin/reportes.html
	    }


	    @GetMapping("/admin/reportes/detalle")
	    @ResponseBody
	    public List<Map<String, Object>> detalleOrdenes(
	            @RequestParam(value = "idTipoPago", required = false) Integer idTipoPago) {

	        return procedimientosAlmacenados.spReportes(1, idTipoPago);
	    }

	   
	    @GetMapping("/admin/reportes/corte")
	    @ResponseBody
	    public List<Map<String, Object>> corteOrdenes() {
	        return procedimientosAlmacenados.spReportes(2, null);
	    }

	   

	    @GetMapping("/admin/reportes/excel")
	    public ResponseEntity<byte[]> descargarExcel(
	            @RequestParam(value = "idTipoPago", required = false) Integer idTipoPago) {

	        try {
	            List<Map<String, Object>> datos = procedimientosAlmacenados.spReportes(1, idTipoPago);
	            byte[] archivo = excelService.generarExcelDetalle(datos);

	            String nombreArchivo = "detalle_ordenes_" + java.time.LocalDate.now() + ".xlsx";

	            return ResponseEntity.ok()
	                    .header(HttpHeaders.CONTENT_DISPOSITION, "attachment; filename=\"" + nombreArchivo + "\"")
	                    .contentType(MediaType.parseMediaType("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"))
	                    .body(archivo);

	        } catch (Exception e) {
	            e.printStackTrace();
	            return ResponseEntity.internalServerError().build();
	        }
	    }
	    
	    
	    
	    
	    
	    
	 // ── Vista panel operador ──────────────────────────────────
	    @GetMapping("/operador/inicio")
	    public String vistaOperador(Model model, HttpSession session) {
	        if (session.getAttribute("nombreUsuario") == null) {
	            return "redirect:/login";
	        }
	        model.addAttribute("nombreUsuario", session.getAttribute("nombreUsuario"));
	        model.addAttribute("nombreNegocio", session.getAttribute("nombreNegocio"));
	        model.addAttribute("rolNombre",     session.getAttribute("rolNombre"));
	        return "operador/inicio";
	    }

	    // ── AJAX: órdenes + ítems por rol (proceso 7) ────────────
	    @GetMapping("/operador/ordenes")
	    @ResponseBody
	    public ResponseEntity<Map<String, List<Map<String, Object>>>> ordenesOperador(
	            HttpSession session) {

	        if (session.getAttribute("nombreUsuario") == null) {
	            return ResponseEntity.status(401).build();
	        }

	        Integer idRol = (Integer) session.getAttribute("idRol");

	        Map<String, List<Map<String, Object>>> data =
	                procedimientosAlmacenados.spOperadorOrdenes(idRol);

	        // Mismo dato que ve Administracion, para que Cocina no tenga que preguntar.
	        procedimientosAlmacenados.inyectarTipoConsumo(data.get("ordenes"));

	        return ResponseEntity.ok(data);
	    }
	    
	  
	    
	    
	    
	    
	    
	    
	    
	    
	    


	    // La gestion de usuarios (/admin/GestionUsuarios, /api/usuarios, /api/roles)
	    // vive en UsuariosController.

	 // ════════════════════════════════════════════════════════════════════════════
	//  AGREGAR A ProcedimientosAlmacenadosController.java
	// ════════════════════════════════════════════════════════════════════════════

	    // ─────────────────────────────────────────────────────────────────────────
	    // POST /api/acceso-modulo
	    // Valida la contraseña maestra antes de entrar a un módulo protegido.
	    // El frontend envía: password + modulo (nombre del módulo para el log)
	    // Spring responde:   { acceso: true/false, redirect: "/ruta" }
	    //
	    // Bloqueo por intentos: se guarda en HttpSession para no necesitar BD.
	    //   - Máximo 3 intentos fallidos → bloqueo 5 minutos
	    // ─────────────────────────────────────────────────────────────────────────
	    @PostMapping("/api/acceso-modulo")
	    @ResponseBody
	    public ResponseEntity<Map<String, Object>> validarAccesoModulo(
	            @RequestParam("password") String password,
	            @RequestParam("modulo")   String modulo,
	            HttpSession session) {

	        // ── Verificar bloqueo por intentos fallidos ──────────────────────────
	        Integer intentosFallidos = (Integer) session.getAttribute("accesoIntentos");
	        Long    bloqueadoHasta   = (Long)    session.getAttribute("accesoBloqueadoHasta");

	        if (bloqueadoHasta != null && System.currentTimeMillis() < bloqueadoHasta) {
	            long segundosRestantes = (bloqueadoHasta - System.currentTimeMillis()) / 1000;
	            return ResponseEntity.status(429).body(Map.of(
	                "acceso",  false,
	                "mensaje", "Demasiados intentos. Espera " + segundosRestantes + " segundos.",
	                "bloqueado", true
	            ));
	        }

	        // ── Validar contraseña contra BD ─────────────────────────────────────
	        boolean accesoCorrecto = procedimientosAlmacenados.spValidarAccesoModulo(password);

	        if (accesoCorrecto) {
	            // Limpiar contadores de intentos
	            session.removeAttribute("accesoIntentos");
	            session.removeAttribute("accesoBloqueadoHasta");
	            // El modulo revisa esta marca en el servidor (ver AccesoModulo).
	            com.icaro.coffeeapp.security.AccesoModulo.conceder(session, modulo);

	            // Determinar ruta de redirección según módulo
	            String redirect = switch (modulo.toLowerCase()) {
	            case "usuarios"     -> "/admin/GestionUsuarios";
	            case "reportes"     -> "/admin/GeneracionReportes";
	            case "inventario"   -> "/admin/gestionInventario";
	            case "gestion"      -> "/admin/gestion";
	            case "salida_stock" -> "";
	            default             -> "/admin/inicio";
	        };

	            System.out.println(">>> Acceso a modulo [" + modulo + "] por usuario: " + session.getAttribute("nombreUsuario"));

	            return ResponseEntity.ok(Map.of(
	                "acceso",   true,
	                "redirect", redirect,
	                "mensaje",  "Acceso concedido"
	            ));

	        } else {
	            // Incrementar contador de intentos fallidos
	            int intentos = (intentosFallidos == null ? 0 : intentosFallidos) + 1;
	            session.setAttribute("accesoIntentos", intentos);

	            if (intentos >= 3) {
	                // Bloquear 5 minutos
	                long bloqueo = System.currentTimeMillis() + (5 * 60 * 1000L);
	                session.setAttribute("accesoBloqueadoHasta", bloqueo);
	                session.removeAttribute("accesoIntentos");

	                System.out.println(">>> BLOQUEO acceso modulos. Usuario: " + session.getAttribute("nombreUsuario") + " - 3 intentos fallidos");

	                return ResponseEntity.status(429).body(Map.of(
	                    "acceso",    false,
	                    "mensaje",   "Demasiados intentos. Bloqueado por 5 minutos.",
	                    "bloqueado", true
	                ));
	            }

	            int restantes = 3 - intentos;
	            return ResponseEntity.status(401).body(Map.of(
	                "acceso",    false,
	                "mensaje",   "Contraseña incorrecta. Te quedan " + restantes + " intento(s).",
	                "bloqueado", false,
	                "intentos",  intentos
	            ));
	        }
	    }
	    
	    
	    
	    
	    
	    
	    
	    
	    
	 // ════════════════════════════════════════════════════════════
	//  AGREGAR A ProcedimientosAlmacenadosController.java
	// ════════════════════════════════════════════════════════════


	    // Listar historial de cierres
	    @GetMapping("/api/cierres")
	    @ResponseBody
	    public ResponseEntity<List<Map<String, Object>>> listarCierres() {
	        return ResponseEntity.ok(procedimientosAlmacenados.spListarCierres());
	    }

	    // Ejecutar cierre del dia
	    @PostMapping("/api/cierres/ejecutar")
	    @ResponseBody
	    public ResponseEntity<Map<String, Object>> ejecutarCierre(
	            @RequestParam(value = "observaciones", required = false) String observaciones,
	            HttpSession session) {

	        String username = (String) session.getAttribute("nombreUsuario");
	        if (username == null) username = "sistema";

	        Map<String, Object> res = procedimientosAlmacenados.spEjecutarCierreDia(username, observaciones);
	        int resultado = (int) res.getOrDefault("resultado", -1);

	        if (resultado == 1)  return ResponseEntity.ok(res);
	        if (resultado == 0)  return ResponseEntity.status(400).body(res);
	        return ResponseEntity.status(500).body(res);
	    }
	    
	    
	    


	    // ════════════════════════════════════════════════════════════════════════
	    //  /admin/inventario/gestionar  — sp_gestion_inventario
	    //  Procesos de lectura (GET) y escritura (POST)
	    // ════════════════════════════════════════════════════════════════════════

	    /**
	     * GET /admin/inventario/gestionar?tipoProceso=N[&idInsumo=X&...]
	     *
	     * Procesos de solo lectura:
	     *   1  → listar insumos activos
	     *   6  → listar categorías de insumo
	     *   7  → listar unidades de medida
	     *   10 → log de movimientos (últimos 200)
	     *   14 → listar insumos desactivados
	     */
	    @GetMapping("/admin/inventario/gestionar")
	    @ResponseBody
	    public ResponseEntity<List<Map<String, Object>>> gestionInventarioGet(
	            @RequestParam("tipoProceso")                          Integer    tipoProceso,
	            @RequestParam(value = "idInsumo",       required = false) Integer idInsumo,
	            @RequestParam(value = "nombre",         required = false) String  nombre,
	            @RequestParam(value = "idCategoria",    required = false) Integer idCategoria,
	            @RequestParam(value = "idUnidad",       required = false) Integer idUnidad,
	            @RequestParam(value = "stockInicial",   required = false) BigDecimal stockInicial,
	            @RequestParam(value = "stockMinimo",    required = false) BigDecimal stockMinimo,
	            @RequestParam(value = "cantidadEntrada",required = false) BigDecimal cantidadEntrada,
	            @RequestParam(value = "descripcion",    required = false) String  descripcion,
	            HttpSession session) {

	        // Solo lecturas: un GET no debe poder disparar altas, salidas ni borrados.
	        if (!INV_LECTURA.contains(tipoProceso)) {
	            return ResponseEntity.badRequest().body(List.of());
	        }

	        String usuario = (String) session.getAttribute("nombreUsuario");

	        List<Map<String, Object>> resultado = procedimientosAlmacenados.spInvGestionar(
	                tipoProceso, idInsumo, nombre, idCategoria, idUnidad,
	                stockInicial, stockMinimo, cantidadEntrada, descripcion, usuario);

	        return ResponseEntity.ok(resultado);
	    }


	    /**
	     * POST /admin/inventario/gestionar
	     *
	     * Procesos de escritura:
	     *   2  → crear insumo
	     *   3  → editar insumo
	     *   4  → desactivar insumo (soft delete)
	     *   5  → entrada de stock
	     *   8  → crear categoría de insumo
	     *   9  → crear unidad de medida
	     *   11 → salida manual de stock
	     *   12 → reactivar insumo
	     *
	     * El 13 (borrado físico, que también borra el historial del insumo)
	     * se queda fuera a propósito.
	     */
	    @PostMapping("/admin/inventario/gestionar")
	    @ResponseBody
	    public ResponseEntity<Map<String, Object>> gestionInventarioPost(
	            @RequestParam("tipoProceso")                              Integer    tipoProceso,
	            @RequestParam(value = "idInsumo",        required = false) Integer  idInsumo,
	            @RequestParam(value = "nombre",          required = false) String   nombre,
	            @RequestParam(value = "idCategoria",     required = false) Integer  idCategoria,
	            @RequestParam(value = "idUnidad",        required = false) Integer  idUnidad,
	            @RequestParam(value = "stockInicial",    required = false) BigDecimal stockInicial,
	            @RequestParam(value = "stockMinimo",     required = false) BigDecimal stockMinimo,
	            @RequestParam(value = "cantidadEntrada", required = false) BigDecimal cantidadEntrada,
	            @RequestParam(value = "descripcion",     required = false) String   descripcion,
	            HttpSession session) {

	        if (!INV_ESCRITURA.contains(tipoProceso)) {
	            return ResponseEntity.badRequest().body(Map.of("resultado", -1, "mensaje", "Proceso no permitido"));
	        }

	        String usuario = (String) session.getAttribute("nombreUsuario");

	        Map<String, Object> resultado = procedimientosAlmacenados.spInvGestionarEscritura(
	                tipoProceso, idInsumo, nombre, idCategoria, idUnidad,
	                stockInicial, stockMinimo, cantidadEntrada, descripcion, usuario);

	        return ResponseEntity.status(statusInventario(resultado)).body(resultado);
	    }


	    // ════════════════════════════════════════════════════════════════════════
	    //  /admin/inventario/recetas  — sp_gestion_recetas
	    //  Procesos de lectura (GET) y escritura (POST)
	    // ════════════════════════════════════════════════════════════════════════

	    /**
	     * GET /admin/inventario/recetas?tipoProceso=N[&idProducto=X&idInsumo=Y&...]
	     *
	     * Procesos de solo lectura:
	     *   1  → receta de un producto        (idProducto requerido)
	     *   5  → lista productos con receta
	     *   6  → receta de una opción/extra   (idProducto = id_subcategoria_opcion)
	     *   10 → lista opciones/extras con receta
	     *   12 → en cuántas recetas está un insumo (idInsumo)
	     */
	    @GetMapping("/admin/inventario/recetas")
	    @ResponseBody
	    public ResponseEntity<List<Map<String, Object>>> recetasGet(
	            @RequestParam("tipoProceso")                                Integer    tipoProceso,
	            @RequestParam(value = "idProducto",       required = false) Integer    idProducto,
	            @RequestParam(value = "idInsumo",         required = false) Integer    idInsumo,
	            @RequestParam(value = "cantidadRequerida",required = false) BigDecimal cantidadRequerida,
	            @RequestParam(value = "idProductoInsumo", required = false) Integer    idProductoInsumo) {

	        if (!RECETA_LECTURA.contains(tipoProceso)) {
	            return ResponseEntity.badRequest().body(List.of());
	        }

	        List<Map<String, Object>> resultado = procedimientosAlmacenados.spRecetasGestionar(
	                tipoProceso, idProducto, idInsumo, cantidadRequerida, idProductoInsumo);

	        return ResponseEntity.ok(resultado);
	    }


	    /**
	     * POST /admin/inventario/recetas
	     *
	     * Procesos de escritura:
	     *   2  → agregar insumo a receta de producto
	     *   3  → editar cantidad en receta de producto
	     *   4  → eliminar insumo de receta de producto
	     *   7  → agregar insumo a receta de opción/extra
	     *   8  → editar cantidad en receta de opción
	     *   9  → eliminar insumo de receta de opción
	     *   11 → cambiar "aplica" en todas las recetas de un insumo (idInsumo, aplica)
	     *
	     * aplica (2, 3, 11): SIEMPRE | LLEVAR | AQUI. En 3, sin aplica conserva el actual.
	     *
	     * Nota: el JS reutiliza los mismos parámetros para producto y opción.
	     *   - Para opciones, "idProductoInsumo" se mapea a idOpcionInsumo en el SP.
	     *   - El SP distingue el contexto por tipoProceso.
	     */
	    @PostMapping("/admin/inventario/recetas")
	    @ResponseBody
	    public ResponseEntity<Map<String, Object>> recetasPost(
	            @RequestParam("tipoProceso")                                Integer    tipoProceso,
	            @RequestParam(value = "idProducto",       required = false) Integer    idProducto,
	            @RequestParam(value = "idInsumo",         required = false) Integer    idInsumo,
	            @RequestParam(value = "cantidadRequerida",required = false) BigDecimal cantidadRequerida,
	            @RequestParam(value = "idProductoInsumo", required = false) Integer    idProductoInsumo,
	            @RequestParam(value = "idOpcionInsumo",   required = false) Integer    idOpcionInsumo,
	            @RequestParam(value = "aplica",           required = false) String     aplica) {

	        if (!RECETA_ESCRITURA.contains(tipoProceso)) {
	            return ResponseEntity.badRequest().body(Map.of("resultado", -1, "mensaje", "Proceso no permitido"));
	        }

	        // Cuando se descuenta la linea: siempre, solo para llevar o solo aqui.
	        // Solo aplica a recetas de producto (2, 3) y al cambio masivo (11).
	        String aplicaNorm = (aplica == null || aplica.isBlank()) ? null : aplica.trim().toUpperCase();
	        if (aplicaNorm != null && !RECETA_APLICA.contains(aplicaNorm)) {
	            return ResponseEntity.badRequest().body(Map.of("resultado", -1, "mensaje", "Elige siempre, para llevar o para comer aquí."));
	        }
	        if (tipoProceso == 11 && (idInsumo == null || aplicaNorm == null)) {
	            return ResponseEntity.badRequest().body(Map.of("resultado", -1, "mensaje", "Falta el insumo o cuándo se descuenta."));
	        }
	        if (!Set.of(2, 3, 11).contains(tipoProceso)) aplicaNorm = null;

	        // Para procesos 7-9 (extras), el JS envía idOpcionInsumo.
	        // Lo unificamos en idProductoInsumo para que el SP lo reciba en param 5.
	        Integer idItem = (idProductoInsumo != null) ? idProductoInsumo : idOpcionInsumo;

	        Map<String, Object> resultado = procedimientosAlmacenados.spRecetasGestionarEscritura(
	                tipoProceso, idProducto, idInsumo, cantidadRequerida, idItem, aplicaNorm);

	        return ResponseEntity.status(statusInventario(resultado)).body(resultado);
	    }

	    private static final Set<Integer> INV_LECTURA      = Set.of(1, 6, 7, 10, 14);
	    private static final Set<Integer> INV_ESCRITURA    = Set.of(2, 3, 4, 5, 8, 9, 11, 12);
	    private static final Set<Integer> RECETA_LECTURA   = Set.of(1, 5, 6, 10, 12);
	    private static final Set<Integer> RECETA_ESCRITURA = Set.of(2, 3, 4, 7, 8, 9, 11);
	    private static final Set<String>  RECETA_APLICA    = Set.of("SIEMPRE", "LLEVAR", "AQUI");

	    /**
	     * 1 = hecho, 0 = aviso (ya existe): 200.
	     * -2 = regla de negocio (insumo en receta, salida mayor al stock): 409,
	     *      con el mensaje del SP para mostrarlo tal cual.
	     * -1 u otro: 500.
	     */
	    private static HttpStatus statusInventario(Map<String, Object> resultado) {
	        int res = resultado.get("resultado") instanceof Number n ? n.intValue() : 1;
	        if (res == 1 || res == 0) return HttpStatus.OK;
	        if (res == -2)            return HttpStatus.CONFLICT;
	        return HttpStatus.INTERNAL_SERVER_ERROR;
	    }

	    
	
	    
	    
}