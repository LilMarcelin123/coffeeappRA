package com.icaro.coffeeapp.controller;

import java.time.LocalDate;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

import org.springframework.http.ResponseEntity;
import org.springframework.security.core.Authentication;
import org.springframework.stereotype.Controller;
import org.springframework.ui.Model;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseBody;

import com.icaro.coffeeapp.service.PersonalService;

import lombok.RequiredArgsConstructor;

/**
 * Gestion → Personal: horario por dia, festivos y faltas, tareas,
 * producto gratis de la semana y checadas.
 *
 * Vive bajo /admin/gestion/**, asi que SecurityConfig lo reserva al
 * Administrador y AccesoModuloInterceptor le pide la contrasena maestra
 * igual que al resto del modulo.
 */
@Controller
@RequiredArgsConstructor
public class PersonalController {

    private static final String BASE = "/admin/gestion/personal";

    private final PersonalService personal;

    @GetMapping(BASE)
    public String pantalla(Model model, Authentication authentication) {
        model.addAttribute("nombreUsuario", authentication.getName());
        model.addAttribute("hoyNegocio", PersonalService.hoyNegocio().toString());
        return "admin/personal";
    }

    // ── Semana ──────────────────────────────────────────────────

    /** Empleados, su semana dia por dia y los festivos de esa semana. */
    @GetMapping(BASE + "/semana")
    @ResponseBody
    public Map<String, Object> semana(@RequestParam(required = false) String fecha) {
        LocalDate dia = fechaO(fecha, PersonalService.hoyNegocio());
        Map<String, Object> salida = new LinkedHashMap<>();
        salida.put("ok", true);
        salida.put("lunes", dia.minusDays(dia.getDayOfWeek().getValue() - 1L).toString());
        salida.put("empleados", personal.empleados());
        salida.put("dias", personal.semana(dia, null));
        salida.put("festivos", personal.festivosDeLaSemana(dia));
        return salida;
    }

    @PostMapping(BASE + "/horario-base/{idUsuario}")
    @ResponseBody
    public ResponseEntity<Map<String, Object>> guardarHorarioBase(
            @PathVariable int idUsuario, @RequestBody HorarioBaseDTO cuerpo,
            Authentication authentication) {
        return PersonalService.respuesta(
                personal.guardarHorarioBase(idUsuario, cuerpo.dias(), authentication.getName()));
    }

    /** tipo vacio = el dia vuelve a su horario normal. */
    @PostMapping(BASE + "/dia")
    @ResponseBody
    public ResponseEntity<Map<String, Object>> marcarDia(
            @RequestBody DiaDTO cuerpo, Authentication authentication) {
        LocalDate fecha = fechaO(cuerpo.fecha(), null);
        if (cuerpo.idUsuario() == null || fecha == null) return rechazo("Falta la persona o la fecha.");
        return PersonalService.respuesta(personal.marcarDia(
                cuerpo.idUsuario(), fecha, cuerpo.tipo(), cuerpo.nota(), authentication.getName()));
    }

    @PostMapping(BASE + "/festivo")
    @ResponseBody
    public ResponseEntity<Map<String, Object>> marcarFestivo(
            @RequestBody FestivoDTO cuerpo, Authentication authentication) {
        LocalDate fecha = fechaO(cuerpo.fecha(), null);
        if (fecha == null) return rechazo("Falta la fecha.");
        return PersonalService.respuesta(
                personal.marcarFestivo(fecha, cuerpo.nombre(), authentication.getName()));
    }

    @DeleteMapping(BASE + "/festivo/{fecha}")
    @ResponseBody
    public ResponseEntity<Map<String, Object>> quitarFestivo(
            @PathVariable String fecha, Authentication authentication) {
        LocalDate dia = fechaO(fecha, null);
        if (dia == null) return rechazo("Falta la fecha.");
        return PersonalService.respuesta(personal.quitarFestivo(dia, authentication.getName()));
    }

    // ── Tareas ──────────────────────────────────────────────────

    /** Catalogo de tareas y quien las hizo en la fecha (sin fecha: hoy). */
    @GetMapping(BASE + "/tareas")
    @ResponseBody
    public Map<String, Object> tareas(@RequestParam(required = false) String fecha) {
        LocalDate dia = fechaO(fecha, PersonalService.hoyNegocio());
        Map<String, Object> salida = new LinkedHashMap<>();
        salida.put("ok", true);
        salida.put("fecha", dia.toString());
        salida.put("tareas", personal.tareas());
        salida.put("avance", personal.avance(dia));
        return salida;
    }

    @PostMapping(BASE + "/tareas")
    @ResponseBody
    public ResponseEntity<Map<String, Object>> guardarTarea(
            @RequestBody TareaDTO cuerpo, Authentication authentication) {
        return PersonalService.respuesta(personal.guardarTarea(
                cuerpo.idTarea(), cuerpo.titulo(), cuerpo.detalle(), cuerpo.idUsuario(),
                cuerpo.repite(), cuerpo.dias(),
                fechaO(cuerpo.desde(), null), fechaO(cuerpo.hasta(), null),
                authentication.getName()));
    }

    @DeleteMapping(BASE + "/tareas/{idTarea}")
    @ResponseBody
    public ResponseEntity<Map<String, Object>> quitarTarea(
            @PathVariable int idTarea, Authentication authentication) {
        return PersonalService.respuesta(personal.quitarTarea(idTarea, authentication.getName()));
    }

    // ── Producto gratis ─────────────────────────────────────────

    /** Catalogo con su marca de permitido y lo tomado en el rango. */
    @GetMapping(BASE + "/productos")
    @ResponseBody
    public Map<String, Object> productos(
            @RequestParam(required = false) String desde,
            @RequestParam(required = false) String hasta) {
        LocalDate hoy = PersonalService.hoyNegocio();
        LocalDate dHasta = fechaO(hasta, hoy);
        LocalDate dDesde = fechaO(desde, dHasta.minusDays(dHasta.getDayOfWeek().getValue() - 1L));
        if (dDesde.isAfter(dHasta)) { LocalDate t = dDesde; dDesde = dHasta; dHasta = t; }

        Map<String, Object> salida = new LinkedHashMap<>();
        salida.put("ok", true);
        salida.put("desde", dDesde.toString());
        salida.put("hasta", dHasta.toString());
        salida.put("catalogo", personal.catalogoProductos());
        salida.put("tomados", personal.bitacoraProductos(dDesde, dHasta));
        return salida;
    }

    @PostMapping(BASE + "/productos/excluidos")
    @ResponseBody
    public ResponseEntity<Map<String, Object>> guardarExcluidos(
            @RequestBody ExcluidosDTO cuerpo, Authentication authentication) {
        return PersonalService.respuesta(
                personal.guardarExcluidos(cuerpo.excluidos(), authentication.getName()));
    }

    /** Natalia registra el producto por alguien (p. ej. no trae su celular). */
    @PostMapping(BASE + "/productos/tomar")
    @ResponseBody
    public ResponseEntity<Map<String, Object>> tomarPor(
            @RequestBody TomaDTO cuerpo, Authentication authentication) {
        if (cuerpo.idUsuario() == null || cuerpo.idProducto() == null) {
            return rechazo("Elige la persona y el producto.");
        }
        return PersonalService.respuesta(personal.tomarProducto(
                cuerpo.idUsuario(), cuerpo.idProducto(), authentication.getName()));
    }

    @DeleteMapping(BASE + "/productos/tomados/{idToma}")
    @ResponseBody
    public ResponseEntity<Map<String, Object>> anularProducto(
            @PathVariable int idToma, Authentication authentication) {
        return PersonalService.respuesta(personal.anularProducto(idToma, authentication.getName()));
    }

    // ── Checadas ────────────────────────────────────────────────

    @GetMapping(BASE + "/checadas")
    @ResponseBody
    public Map<String, Object> checadas(
            @RequestParam(required = false) String desde,
            @RequestParam(required = false) String hasta,
            @RequestParam(required = false) Integer idUsuario) {
        LocalDate hoy = PersonalService.hoyNegocio();
        LocalDate dHasta = fechaO(hasta, hoy);
        LocalDate dDesde = fechaO(desde, dHasta.minusDays(6));
        if (dDesde.isAfter(dHasta)) { LocalDate t = dDesde; dDesde = dHasta; dHasta = t; }

        Map<String, Object> salida = new LinkedHashMap<>();
        salida.put("ok", true);
        salida.put("desde", dDesde.toString());
        salida.put("hasta", dHasta.toString());
        salida.put("checadas", personal.bitacoraChecadas(dDesde, dHasta, idUsuario));
        return salida;
    }

    @PostMapping(BASE + "/checadas")
    @ResponseBody
    public ResponseEntity<Map<String, Object>> checadaManual(
            @RequestBody ChecadaDTO cuerpo, Authentication authentication) {
        if (cuerpo.idUsuario() == null) return rechazo("Elige a la persona.");
        return PersonalService.respuesta(personal.checadaManual(
                cuerpo.idUsuario(), cuerpo.tipo(), cuerpo.hora(), cuerpo.nota(),
                authentication.getName()));
    }

    @PostMapping(BASE + "/checadas/{idChecada}/anular")
    @ResponseBody
    public ResponseEntity<Map<String, Object>> anularChecada(
            @PathVariable int idChecada, @RequestBody NotaDTO cuerpo,
            Authentication authentication) {
        return PersonalService.respuesta(
                personal.anularChecada(idChecada, cuerpo.nota(), authentication.getName()));
    }

    // ── Apoyos ──────────────────────────────────────────────────

    private static ResponseEntity<Map<String, Object>> rechazo(String mensaje) {
        Map<String, Object> cuerpo = new LinkedHashMap<>();
        cuerpo.put("resultado", 0);
        cuerpo.put("mensaje", mensaje);
        return ResponseEntity.badRequest().body(cuerpo);
    }

    private static LocalDate fechaO(String valor, LocalDate porDefecto) {
        try {
            return (valor == null || valor.isBlank()) ? porDefecto : LocalDate.parse(valor.trim());
        } catch (java.time.format.DateTimeParseException e) {
            return porDefecto;
        }
    }

    public record HorarioBaseDTO(List<Integer> dias) { }
    public record DiaDTO(Integer idUsuario, String fecha, String tipo, String nota) { }
    public record FestivoDTO(String fecha, String nombre) { }
    public record TareaDTO(Integer idTarea, String titulo, String detalle, Integer idUsuario,
                           String repite, List<Integer> dias, String desde, String hasta) { }
    public record ExcluidosDTO(List<Integer> excluidos) { }
    public record TomaDTO(Integer idUsuario, Integer idProducto) { }
    public record ChecadaDTO(Integer idUsuario, String tipo, String hora, String nota) { }
    public record NotaDTO(String nota) { }
}
