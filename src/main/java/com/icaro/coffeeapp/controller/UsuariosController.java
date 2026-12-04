package com.icaro.coffeeapp.controller;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;

import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.security.core.session.SessionInformation;
import org.springframework.security.core.session.SessionRegistry;
import org.springframework.security.core.userdetails.UserDetails;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseBody;

import com.icaro.coffeeapp.security.AccesoModulo;
import com.icaro.coffeeapp.service.ProcedimientosAlmacenados;

import jakarta.servlet.http.HttpSession;
import lombok.extern.slf4j.Slf4j;

/**
 * Gestion de usuarios (pantalla /admin/GestionUsuarios y /api/usuarios).
 *
 * Reglas que antes no existian y que evitan dejar el sistema sin acceso:
 *  - nadie se puede borrar a si mismo ni quitarse el rol de administrador;
 *  - no se puede borrar ni degradar al ultimo administrador;
 *  - solo se aceptan los roles que el login sabe manejar (1 a 7).
 * Al borrar a alguien, o cambiarle rol, usuario o contrasena, sus sesiones
 * abiertas se cierran: antes seguia trabajando hasta que la sesion caducaba.
 * Todo exige la contrasena maestra vigente (ver AccesoModulo).
 */
@Slf4j
@Controller
public class UsuariosController {

    static final String MODULO = "usuarios";
    static final int ROL_ADMIN = 1;
    /** Los roles que SecurityUser convierte en permisos; cualquier otro no puede entrar. */
    static final Set<Integer> ROLES_VALIDOS = Set.of(1, 2, 3, 4, 5, 6, 7);

    private final ProcedimientosAlmacenados procedimientos;
    private final SessionRegistry sessionRegistry;

    public UsuariosController(ProcedimientosAlmacenados procedimientos, SessionRegistry sessionRegistry) {
        this.procedimientos = procedimientos;
        this.sessionRegistry = sessionRegistry;
    }

    // ── Pantalla ────────────────────────────────────────────────────────────

    @GetMapping("/admin/GestionUsuarios")
    public String pantalla(Model model, HttpSession session, Authentication auth) {
        if (!AccesoModulo.vigente(session, MODULO)) return "redirect:/admin/inicio";
        model.addAttribute("usuarioActual", auth.getName());
        return "admin/GestionUsuarios";
    }

    /** Ruta vieja: lleva a la misma pantalla. */
    @GetMapping("/admin/usuarios")
    public String rutaVieja() {
        return "redirect:/admin/GestionUsuarios";
    }

    // ── Consultas ───────────────────────────────────────────────────────────

    @GetMapping("/api/usuarios")
    @ResponseBody
    public ResponseEntity<?> listar(HttpSession session) {
        if (!AccesoModulo.vigente(session, MODULO)) return sinAcceso();
        return ResponseEntity.ok(procedimientos.spListarUsuarios());
    }

    @GetMapping("/api/usuarios/{id}")
    @ResponseBody
    public ResponseEntity<?> obtener(@PathVariable("id") Integer id, HttpSession session) {
        if (!AccesoModulo.vigente(session, MODULO)) return sinAcceso();
        Map<String, Object> usuario = procedimientos.spObtenerUsuarioPorId(id);
        if (usuario == null) return error(HttpStatus.NOT_FOUND, "Usuario no encontrado");
        return ResponseEntity.ok(usuario);
    }

    @GetMapping("/api/roles")
    @ResponseBody
    public ResponseEntity<?> roles(HttpSession session) {
        if (!AccesoModulo.vigente(session, MODULO)) return sinAcceso();
        List<Map<String, Object>> roles = procedimientos.obtenerRoles().stream()
                .filter(r -> r.get("ID") instanceof Number n && ROLES_VALIDOS.contains(n.intValue()))
                .toList();
        return ResponseEntity.ok(roles);
    }

    @GetMapping("/api/usuarios/verificar-username")
    @ResponseBody
    public ResponseEntity<?> verificarUsername(
            @RequestParam("username") String username,
            @RequestParam(value = "idExcluir", defaultValue = "0") Integer idExcluir,
            HttpSession session) {
        if (!AccesoModulo.vigente(session, MODULO)) return sinAcceso();
        return ResponseEntity.ok(Map.of("disponible",
                procedimientos.spVerificarUsername(limpiar(username), idExcluir)));
    }

    // ── Alta ────────────────────────────────────────────────────────────────

    @PostMapping("/api/usuarios")
    @ResponseBody
    public ResponseEntity<?> crear(
            @RequestParam(value = "username", required = false) String username,
            @RequestParam(value = "password", required = false) String password,
            @RequestParam(value = "telefono", required = false) String telefono,
            @RequestParam(value = "id_rol",   required = false) Integer idRol,
            HttpSession session, Authentication auth) {

        if (!AccesoModulo.vigente(session, MODULO)) return sinAcceso();

        String user = limpiar(username);
        String tel  = soloDigitos(telefono);
        String problema = validar(user, null, password, true, tel, idRol);
        if (problema != null) return error(HttpStatus.BAD_REQUEST, problema);

        Map<String, Object> r = procedimientos.spCrearUsuario(user, password, tel, idRol);
        int resultado = resultado(r);
        if (resultado == 0) {
            log.info("Usuario creado: {} (rol {}) por {}", user, idRol, auth.getName());
            return ResponseEntity.status(HttpStatus.CREATED).body(r);
        }
        return ResponseEntity.status(resultado == 1 || resultado == 2
                ? HttpStatus.CONFLICT : HttpStatus.INTERNAL_SERVER_ERROR).body(r);
    }

    // ── Edicion ─────────────────────────────────────────────────────────────

    @PutMapping("/api/usuarios/{id}")
    @ResponseBody
    public ResponseEntity<?> editar(
            @PathVariable("id") Integer id,
            @RequestParam(value = "username", required = false) String username,
            @RequestParam(value = "password", required = false) String password,
            @RequestParam(value = "telefono", required = false) String telefono,
            @RequestParam(value = "id_rol",   required = false) Integer idRol,
            HttpSession session, Authentication auth) {

        if (!AccesoModulo.vigente(session, MODULO)) return sinAcceso();

        Map<String, Object> actual = procedimientos.spObtenerUsuarioPorId(id);
        if (actual == null) return error(HttpStatus.NOT_FOUND, "Usuario no encontrado");

        String userAntes = String.valueOf(actual.get("username"));
        boolean cambiaPassword = password != null && !password.isEmpty();
        String user = limpiar(username);
        String tel  = soloDigitos(telefono);
        String problema = validar(user, userAntes, cambiaPassword ? password : null, false, tel, idRol);
        if (problema != null) return error(HttpStatus.BAD_REQUEST, problema);

        int rolAntes     = entero(actual.get("id_rol"));
        boolean esUnoMismo = userAntes.equalsIgnoreCase(auth.getName());

        if (rolAntes == ROL_ADMIN && idRol != ROL_ADMIN) {
            if (esUnoMismo)
                return error(HttpStatus.CONFLICT, "No puedes quitarte a ti mismo el rol de Administrador.");
            if (contarAdministradores() <= 1)
                return error(HttpStatus.CONFLICT, "Es el único Administrador: no se le puede quitar el rol.");
        }

        Map<String, Object> r = procedimientos.spEditarUsuario(id, user, cambiaPassword ? password : null, tel, idRol);
        int resultado = resultado(r);
        if (resultado != 0) {
            return ResponseEntity.status(resultado == 1 || resultado == 2
                    ? HttpStatus.CONFLICT : HttpStatus.INTERNAL_SERVER_ERROR).body(r);
        }

        boolean cambiaUsuario = !userAntes.equals(user);
        boolean cambiaRol     = rolAntes != idRol;
        Map<String, Object> respuesta = new LinkedHashMap<>(r);

        if (esUnoMismo) {
            // La propia sesion guarda el nombre viejo: si cambio, hay que volver a entrar.
            if (cambiaUsuario) {
                cerrarSesiones(userAntes, null);
                respuesta.put("cerrarSesion", true);
            } else if (cambiaPassword) {
                cerrarSesiones(userAntes, session.getId());   // otros equipos, no este
            }
        } else if (cambiaUsuario || cambiaRol || cambiaPassword) {
            int cerradas = cerrarSesiones(userAntes, null);
            if (cerradas > 0) respuesta.put("sesionesCerradas", cerradas);
        }

        log.info("Usuario {} editado por {} (usuario:{} rol:{} password:{})",
                userAntes, auth.getName(), cambiaUsuario, cambiaRol, cambiaPassword);
        return ResponseEntity.ok(respuesta);
    }

    // ── Baja ────────────────────────────────────────────────────────────────

    @DeleteMapping("/api/usuarios/{id}")
    @ResponseBody
    public ResponseEntity<?> eliminar(@PathVariable("id") Integer id, HttpSession session, Authentication auth) {
        if (!AccesoModulo.vigente(session, MODULO)) return sinAcceso();

        Map<String, Object> actual = procedimientos.spObtenerUsuarioPorId(id);
        if (actual == null) return error(HttpStatus.NOT_FOUND, "Usuario no encontrado");

        String username = String.valueOf(actual.get("username"));
        if (username.equalsIgnoreCase(auth.getName()))
            return error(HttpStatus.CONFLICT, "No puedes eliminar tu propio usuario.");
        if (entero(actual.get("id_rol")) == ROL_ADMIN && contarAdministradores() <= 1)
            return error(HttpStatus.CONFLICT, "Es el único Administrador: no se puede eliminar.");

        Map<String, Object> r = procedimientos.spEliminarUsuario(id);
        int resultado = resultado(r);
        if (resultado == 0) {
            int cerradas = cerrarSesiones(username, null);
            log.info("Usuario {} eliminado por {} (sesiones cerradas: {})", username, auth.getName(), cerradas);
            return ResponseEntity.ok(r);
        }
        return ResponseEntity.status(resultado == 3 ? HttpStatus.NOT_FOUND : HttpStatus.INTERNAL_SERVER_ERROR).body(r);
    }

    // ── Apoyo ───────────────────────────────────────────────────────────────

    /** usernameAnterior: al editar, un nombre que no cambia no se vuelve a juzgar. */
    private String validar(String username, String usernameAnterior, String password,
                           boolean passwordObligatoria, String telefono, Integer idRol) {
        if (username.isEmpty()) return "Escribe el nombre de usuario.";
        if (!username.equals(usernameAnterior)) {
            if (username.length() > 50) return "El usuario no puede pasar de 50 caracteres.";
            if (username.chars().anyMatch(Character::isWhitespace)) return "El usuario no puede llevar espacios.";
        }

        if (password == null || password.isEmpty()) {
            if (passwordObligatoria) return "Escribe una contraseña.";
        } else {
            if (password.length() < 6) return "La contraseña debe tener al menos 6 caracteres.";
            // BCrypt solo usa los primeros 72 bytes y Spring rechaza los mas largos.
            if (password.getBytes(java.nio.charset.StandardCharsets.UTF_8).length > 72)
                return "La contraseña es demasiado larga (máximo 72 caracteres).";
            if (!password.equals(password.strip()))
                return "La contraseña no puede empezar ni terminar con espacios.";
        }

        if (telefono.length() < 10 || telefono.length() > 15) return "El teléfono debe tener 10 dígitos (o hasta 15 con lada).";

        if (idRol == null || !ROLES_VALIDOS.contains(idRol)) return "Elige un rol válido.";
        return null;
    }

    private int contarAdministradores() {
        return (int) procedimientos.spListarUsuarios().stream()
                .filter(u -> entero(u.get("id_rol")) == ROL_ADMIN)
                .count();
    }

    /**
     * Cierra las sesiones abiertas de un usuario. En la siguiente peticion lo
     * manda a /login?expired. Devuelve cuantas cerro.
     */
    private int cerrarSesiones(String username, String excepto) {
        int cerradas = 0;
        for (Object principal : sessionRegistry.getAllPrincipals()) {
            if (!(principal instanceof UserDetails ud) || !ud.getUsername().equalsIgnoreCase(username)) continue;
            for (SessionInformation info : sessionRegistry.getAllSessions(principal, false)) {
                if (Objects.equals(info.getSessionId(), excepto)) continue;
                info.expireNow();
                cerradas++;
            }
        }
        return cerradas;
    }

    private static String limpiar(String s) { return s == null ? "" : s.strip(); }

    private static String soloDigitos(String s) { return s == null ? "" : s.replaceAll("\\D", ""); }

    private static int entero(Object o) { return o instanceof Number n ? n.intValue() : -1; }

    private static int resultado(Map<String, Object> r) { return entero(r.get("resultado")); }

    private static ResponseEntity<Map<String, Object>> error(HttpStatus status, String mensaje) {
        return ResponseEntity.status(status).body(Map.of("resultado", -1, "mensaje", mensaje));
    }

    private static ResponseEntity<Map<String, Object>> sinAcceso() {
        return ResponseEntity.status(HttpStatus.FORBIDDEN).body(Map.of(
                "acceso", false,
                "mensaje", "Por seguridad, vuelve a entrar a Usuarios con la contraseña maestra.",
                "redirect", "/admin/inicio"));
    }
}
