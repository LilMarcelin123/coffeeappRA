/* ================================================================
   AccesoVencido.js — contraseña maestra vencida
   /js/Comun/AccesoVencido.js

   Inventario, Reportes y Gestión piden la contraseña maestra también
   en el servidor (AccesoModuloInterceptor). La marca dura 30 minutos
   sin uso; si vence con la pantalla abierta, las llamadas responden
   403 con la cabecera X-Acceso-Modulo. Aquí se atiende una sola vez:
   aviso y de regreso a Inicio para volver a escribirla.

   Va como script clásico ANTES de los módulos de la pantalla, para
   envolver fetch antes de que lo usen.
   ================================================================ */
(function () {
    var avisado = false;

    function vencido() {
        if (avisado) return;
        avisado = true;
        var aviso = document.createElement("div");
        aviso.setAttribute("role", "alert");
        aviso.style.cssText = "position:fixed;left:50%;top:24px;transform:translateX(-50%);z-index:2000;"
            + "background:#3B1F0A;color:#fff;padding:14px 22px;border-radius:14px;"
            + "font:500 .92rem Poppins,system-ui,sans-serif;box-shadow:0 16px 40px -12px rgba(0,0,0,.5)";
        aviso.textContent = "Por seguridad, vuelve a entrar con la contraseña maestra.";
        document.body.appendChild(aviso);
        setTimeout(function () { window.location.href = "/admin/inicio"; }, 1800);
    }

    var fetchOriginal = window.fetch;
    if (fetchOriginal) {
        window.fetch = function () {
            return fetchOriginal.apply(this, arguments).then(function (res) {
                if (res.status === 403 && res.headers.get("X-Acceso-Modulo")) vencido();
                return res;
            });
        };
    }

    function engancharJQuery() {
        if (!window.jQuery) return;
        window.jQuery(document).ajaxError(function (_e, xhr) {
            if (xhr && xhr.status === 403 && xhr.getResponseHeader("X-Acceso-Modulo")) vencido();
        });
    }
    if (window.jQuery) engancharJQuery();
    else document.addEventListener("DOMContentLoaded", engancharJQuery);
})();
