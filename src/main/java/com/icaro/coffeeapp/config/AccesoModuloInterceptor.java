package com.icaro.coffeeapp.config;

import java.io.IOException;
import java.util.List;

import org.springframework.http.MediaType;
import org.springframework.stereotype.Component;
import org.springframework.util.AntPathMatcher;
import org.springframework.web.servlet.HandlerInterceptor;

import com.icaro.coffeeapp.security.AccesoModulo;

import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;

/**
 * Contrasena maestra de Inventario, Reportes y Gestion, revisada en el servidor.
 *
 * Antes la contrasena solo se pedia en el navegador: escribir la URL a mano
 * se la saltaba. Ahora cada ruta del modulo exige la marca que deja
 * /api/acceso-modulo (ver AccesoModulo). Usuarios hace la misma revision en
 * su propio controlador.
 *
 * Sin la marca: una pantalla regresa a Inicio; una llamada de datos responde
 * 403 con la cabecera X-Acceso-Modulo, que js/Comun/AccesoVencido.js atiende.
 */
@Component
public class AccesoModuloInterceptor implements HandlerInterceptor {

    record Regla(String modulo, List<String> rutas) {}

    static final List<Regla> REGLAS = List.of(
            new Regla("inventario", List.of("/admin/gestionInventario", "/admin/inventario/**")),
            new Regla("reportes",   List.of("/admin/GeneracionReportes", "/admin/reportes", "/admin/reportes/**",
                                            "/admin/caja/**")),
            new Regla("gestion",    List.of("/admin/gestion", "/admin/gestion/**")));

    /** Todas las rutas, para registrar el interceptor. */
    static String[] rutas() {
        return REGLAS.stream().flatMap(r -> r.rutas().stream()).toArray(String[]::new);
    }

    private final AntPathMatcher matcher = new AntPathMatcher();

    @Override
    public boolean preHandle(HttpServletRequest request, HttpServletResponse response, Object handler)
            throws IOException {

        String ruta = request.getRequestURI().substring(request.getContextPath().length());
        if (esAvisoDeStockDeInicio(request, ruta)) return true;

        for (Regla regla : REGLAS) {
            if (regla.rutas().stream().noneMatch(p -> matcher.match(p, ruta))) continue;
            if (AccesoModulo.vigente(request.getSession(false), regla.modulo())) return true;
            rechazar(request, response);
            return false;
        }
        return true;
    }

    /**
     * Inicio lee la lista de insumos (tipoProceso=1) para el aviso de stock
     * bajo en la tarjeta de Inventario, sin pedir la contrasena. Solo esa
     * lectura queda libre; cualquier cambio sigue protegido.
     */
    private boolean esAvisoDeStockDeInicio(HttpServletRequest request, String ruta) {
        return "GET".equals(request.getMethod())
                && "/admin/inventario/gestionar".equals(ruta)
                && "1".equals(request.getParameter("tipoProceso"));
    }

    private void rechazar(HttpServletRequest request, HttpServletResponse response) throws IOException {
        String accept = request.getHeader("Accept");
        boolean esPantalla = "GET".equals(request.getMethod())
                && accept != null && accept.contains(MediaType.TEXT_HTML_VALUE)
                && request.getHeader("X-Requested-With") == null;

        if (esPantalla) {
            response.sendRedirect(request.getContextPath() + "/admin/inicio");
            return;
        }
        response.setStatus(HttpServletResponse.SC_FORBIDDEN);
        response.setHeader("X-Acceso-Modulo", "vencido");
        response.setContentType("application/json;charset=UTF-8");
        response.getWriter().write("{\"resultado\":0,\"acceso\":false,"
                + "\"mensaje\":\"Por seguridad, vuelve a entrar al módulo con la contraseña maestra.\","
                + "\"redirect\":\"/admin/inicio\"}");
    }
}
