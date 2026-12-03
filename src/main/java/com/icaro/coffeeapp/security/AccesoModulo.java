package com.icaro.coffeeapp.security;

import java.util.Locale;

import jakarta.servlet.http.HttpSession;

/**
 * Acceso a los modulos protegidos con la contrasena maestra.
 *
 * Antes la contrasena solo se pedia en el navegador: quien escribiera
 * la URL a mano entraba sin ella. Ahora /api/acceso-modulo deja una marca
 * en la sesion y el modulo la revisa en el servidor.
 *
 * La marca dura 30 minutos desde el ultimo uso: mientras se trabaja en
 * el modulo se renueva sola; si la pantalla se queda abierta y nadie la
 * toca, hay que volver a escribir la contrasena.
 */
public final class AccesoModulo {

    public static final long VIGENCIA_MS = 30 * 60 * 1000L;

    private AccesoModulo() {}

    private static String clave(String modulo) {
        return "accesoModulo." + modulo.toLowerCase(Locale.ROOT);
    }

    public static void conceder(HttpSession session, String modulo) {
        if (session == null || modulo == null) return;
        session.setAttribute(clave(modulo), System.currentTimeMillis());
    }

    /** true si la contrasena se dio hace menos de 30 minutos de inactividad; renueva el plazo. */
    public static boolean vigente(HttpSession session, String modulo) {
        if (session == null) return false;
        Object valor = session.getAttribute(clave(modulo));
        if (!(valor instanceof Long desde)) return false;
        long ahora = System.currentTimeMillis();
        if (ahora - desde > VIGENCIA_MS) {
            session.removeAttribute(clave(modulo));
            return false;
        }
        session.setAttribute(clave(modulo), ahora);
        return true;
    }
}
