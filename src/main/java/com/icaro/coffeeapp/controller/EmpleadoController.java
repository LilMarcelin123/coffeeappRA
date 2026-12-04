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
import org.springframework.web.bind.annotation.ResponseBody;

import com.icaro.coffeeapp.model.SecurityUser;
import com.icaro.coffeeapp.service.PersonalService;

import lombok.RequiredArgsConstructor;

/**
 * Pantalla del empleado (rol 7): su semana, sus tareas de hoy, sus
 * checadas, sus faltas y su producto gratis de la semana.
 *
 * El id de la persona sale SIEMPRE de la sesion, nunca del navegador:
 * nadie puede ver ni checar por otro cambiando un numero en la peticion.
 * SecurityConfig reserva /empleado/** al rol EMPLEADO.
 */
@Controller
@RequiredArgsConstructor
public class EmpleadoController {

    private final PersonalService personal;

    @GetMapping("/empleado/inicio")
    public String inicio(Model model, Authentication authentication) {
        model.addAttribute("nombreUsuario", authentication.getName());
        model.addAttribute("hoyNegocio", PersonalService.hoyNegocio().toString());
        return "empleado/inicio";
    }

    /** Todo lo que pinta la pantalla, en una sola respuesta. */
    @GetMapping("/empleado/datos")
    @ResponseBody
    public Map<String, Object> datos(Authentication authentication) {
        int yo = idDe(authentication);
        LocalDate hoy = PersonalService.hoyNegocio();

        Map<String, Object> salida = new LinkedHashMap<>();
        salida.put("ok", true);
        salida.put("hoy", hoy.toString());
        salida.put("nombre", authentication.getName());
        salida.put("semana", personal.semana(hoy, yo));
        salida.put("checadas", personal.checadasDeHoy(yo));
        salida.put("tareas", personal.tareasDe(yo, hoy));
        salida.put("producto", personal.productoDeLaSemana(yo));
        salida.put("faltas", personal.faltas(yo, hoy.minusWeeks(8)));
        return salida;
    }

    @PostMapping("/empleado/checar")
    @ResponseBody
    public ResponseEntity<Map<String, Object>> checar(
            @RequestBody ChecarDTO cuerpo, Authentication authentication) {
        return PersonalService.respuesta(
                personal.checar(idDe(authentication), cuerpo.tipo(), authentication.getName()));
    }

    @PostMapping("/empleado/tareas/{idTarea}")
    @ResponseBody
    public ResponseEntity<Map<String, Object>> palomear(
            @PathVariable int idTarea, Authentication authentication) {
        return PersonalService.respuesta(
                personal.palomear(idTarea, idDe(authentication), true, authentication.getName()));
    }

    @DeleteMapping("/empleado/tareas/{idTarea}")
    @ResponseBody
    public ResponseEntity<Map<String, Object>> quitarPalomeo(
            @PathVariable int idTarea, Authentication authentication) {
        return PersonalService.respuesta(
                personal.palomear(idTarea, idDe(authentication), false, authentication.getName()));
    }

    /** Los productos que se pueden tomar gratis. */
    @GetMapping("/empleado/productos")
    @ResponseBody
    public List<Map<String, Object>> productos() {
        return personal.productosPermitidos();
    }

    @PostMapping("/empleado/producto")
    @ResponseBody
    public ResponseEntity<Map<String, Object>> tomar(
            @RequestBody ProductoDTO cuerpo, Authentication authentication) {
        if (cuerpo.idProducto() == null) {
            Map<String, Object> error = new LinkedHashMap<>();
            error.put("resultado", 0);
            error.put("mensaje", "Elige un producto.");
            return ResponseEntity.badRequest().body(error);
        }
        return PersonalService.respuesta(personal.tomarProducto(
                idDe(authentication), cuerpo.idProducto(), authentication.getName()));
    }

    private static int idDe(Authentication authentication) {
        return ((SecurityUser) authentication.getPrincipal()).getIdUsuario();
    }

    public record ChecarDTO(String tipo) { }
    public record ProductoDTO(Integer idProducto) { }
}
