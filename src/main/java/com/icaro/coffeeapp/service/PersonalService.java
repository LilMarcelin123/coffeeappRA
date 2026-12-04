package com.icaro.coffeeapp.service;

import java.sql.CallableStatement;
import java.sql.Connection;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.sql.Types;
import java.time.LocalDate;
import java.time.LocalDateTime;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.stream.Collectors;

import org.springframework.http.ResponseEntity;
import org.springframework.stereotype.Service;

import com.icaro.coffeeapp.utils.ConexionJDBC;

import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;

/**
 * Personal: horario por dia, tareas, checadas y el producto gratis de
 * la semana. Lo usan Gestion → Personal (admin) y la pantalla del
 * empleado (rol 7).
 *
 * Todo pasa por los cuatro sp_personal_*. Las fechas viajan como texto
 * AAAA-MM-DD en los dos sentidos: asi ni el driver ni el navegador las
 * recorren de zona (produccion corre en UTC y la app en hora de Mexico).
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class PersonalService {

    private static final ZoneId ZONA = ZoneId.of("America/Mexico_City");
    private static final int    HORA_CORTE = 1;

    private static final String SP_HORARIO  = "{CALL sp_personal_horario(?,?,?,?,?,?)}";
    private static final String SP_TAREAS   = "{CALL sp_personal_tareas(?,?,?,?,?,?,?,?,?,?,?)}";
    private static final String SP_CHECADAS = "{CALL sp_personal_checadas(?,?,?,?,?,?,?,?,?)}";
    private static final String SP_PRODUCTO = "{CALL sp_personal_producto(?,?,?,?,?,?,?,?)}";

    private final ConexionJDBC conexionJDBC;

    /** Dia de negocio en curso (de 01:00 a 01:00, hora de Mexico). */
    public static LocalDate hoyNegocio() {
        return LocalDateTime.now(ZONA).minusHours(HORA_CORTE).toLocalDate();
    }

    // ── Horario ─────────────────────────────────────────────────

    /** Semana (lunes a domingo) que contiene a fecha. idUsuario null = todos. */
    public List<Map<String, Object>> semana(LocalDate fecha, Integer idUsuario) {
        return filas(SP_HORARIO, 1, idUsuario, fecha, null, null, null);
    }

    public List<Map<String, Object>> empleados() {
        return filas(SP_HORARIO, 8, null, null, null, null, null);
    }

    public List<Map<String, Object>> festivosDeLaSemana(LocalDate fecha) {
        return filas(SP_HORARIO, 10, null, fecha, null, null, null);
    }

    /** Dias que trabaja normalmente: 1 = lunes … 7 = domingo. */
    public Map<String, Object> guardarHorarioBase(int idUsuario, List<Integer> dias, String usuario) {
        String lista = dias == null ? "" : dias.stream()
                .filter(d -> d != null && d >= 1 && d <= 7)
                .distinct().sorted()
                .map(String::valueOf)
                .collect(Collectors.joining(","));
        return unaFila(SP_HORARIO, 3, idUsuario, null, null, lista, usuario);
    }

    /** tipo vacio o null: el dia vuelve a su horario normal. */
    public Map<String, Object> marcarDia(int idUsuario, LocalDate fecha, String tipo,
                                         String nota, String usuario) {
        if (tipo == null || tipo.isBlank()) {
            return unaFila(SP_HORARIO, 5, idUsuario, fecha, null, null, usuario);
        }
        return unaFila(SP_HORARIO, 4, idUsuario, fecha, tipo, nota, usuario);
    }

    public Map<String, Object> marcarFestivo(LocalDate fecha, String nombre, String usuario) {
        return unaFila(SP_HORARIO, 6, null, fecha, null, nombre, usuario);
    }

    public Map<String, Object> quitarFestivo(LocalDate fecha, String usuario) {
        return unaFila(SP_HORARIO, 7, null, fecha, null, null, usuario);
    }

    /** Faltas, permisos y vacaciones desde una fecha (sin fecha: 8 semanas). */
    public List<Map<String, Object>> faltas(int idUsuario, LocalDate desde) {
        return filas(SP_HORARIO, 9, idUsuario, desde, null, null, null);
    }

    // ── Tareas ──────────────────────────────────────────────────

    public List<Map<String, Object>> tareas() {
        return filas(SP_TAREAS, 1, null, null, null, null, null, null, null, null, null, null);
    }

    /** idTarea null = alta. idUsuario null = para todos los que trabajan ese dia. */
    public Map<String, Object> guardarTarea(Integer idTarea, String titulo, String detalle,
                                            Integer idUsuario, String repite, List<Integer> dias,
                                            LocalDate desde, LocalDate hasta, String usuario) {
        String lista = dias == null ? null : dias.stream()
                .filter(d -> d != null)
                .distinct().sorted()
                .map(String::valueOf)
                .collect(Collectors.joining(","));
        return unaFila(SP_TAREAS, idTarea == null ? 2 : 3, idTarea, idUsuario, null,
                       titulo, detalle, repite, lista, desde, hasta, usuario);
    }

    public Map<String, Object> quitarTarea(int idTarea, String usuario) {
        return unaFila(SP_TAREAS, 4, idTarea, null, null, null, null, null, null, null, null, usuario);
    }

    /** Tareas que le tocan a una persona en una fecha (sin fecha: hoy). */
    public List<Map<String, Object>> tareasDe(int idUsuario, LocalDate fecha) {
        return filas(SP_TAREAS, 5, null, idUsuario, fecha, null, null, null, null, null, null, null);
    }

    /** Palomea (hecha = true) o quita el palomeo de hoy. */
    public Map<String, Object> palomear(int idTarea, int idUsuario, boolean hecha, String usuario) {
        return unaFila(SP_TAREAS, hecha ? 6 : 7, idTarea, idUsuario, null,
                       null, null, null, null, null, null, usuario);   // 11 parametros
    }

    /** Cada tarea del dia por cada persona a la que le toca. */
    public List<Map<String, Object>> avance(LocalDate fecha) {
        return filas(SP_TAREAS, 8, null, null, fecha, null, null, null, null, null, null, null);
    }

    // ── Checadas ────────────────────────────────────────────────

    /** tipo: lo que la pantalla cree que sigue (ENTRADA o SALIDA). */
    public Map<String, Object> checar(int idUsuario, String tipo, String usuario) {
        return unaFila(SP_CHECADAS, 1, null, idUsuario, tipo, null, null, null, null, usuario);
    }

    public List<Map<String, Object>> checadasDeHoy(int idUsuario) {
        return filas(SP_CHECADAS, 2, null, idUsuario, null, null, null, null, null, null);
    }

    public List<Map<String, Object>> bitacoraChecadas(LocalDate desde, LocalDate hasta, Integer idUsuario) {
        return filas(SP_CHECADAS, 3, null, idUsuario, null, null, desde, hasta, null, null);
    }

    /** hora: AAAA-MM-DDTHH:MM en hora de Mexico. La nota es obligatoria. */
    public Map<String, Object> checadaManual(int idUsuario, String tipo, String hora,
                                             String nota, String usuario) {
        return unaFila(SP_CHECADAS, 4, null, idUsuario, tipo, hora, null, null, nota, usuario);
    }

    public Map<String, Object> anularChecada(int idChecada, String nota, String usuario) {
        return unaFila(SP_CHECADAS, 5, idChecada, null, null, null, null, null, nota, usuario);
    }

    // ── Producto gratis ─────────────────────────────────────────

    /** Todos los productos activos, con su marca de permitido. */
    public List<Map<String, Object>> catalogoProductos() {
        return filas(SP_PRODUCTO, 1, null, null, null, null, null, null, null);
    }

    /** Reemplaza la lista de productos que NO se pueden tomar gratis. */
    public Map<String, Object> guardarExcluidos(List<Integer> excluidos, String usuario) {
        String lista = excluidos == null ? "" : excluidos.stream()
                .filter(id -> id != null && id > 0)
                .distinct()
                .map(String::valueOf)
                .collect(Collectors.joining(","));
        return unaFila(SP_PRODUCTO, 2, null, null, null, lista, null, null, usuario);
    }

    public List<Map<String, Object>> productosPermitidos() {
        return filas(SP_PRODUCTO, 3, null, null, null, null, null, null, null);
    }

    /** El producto que la persona ya tomo esta semana, o null. */
    public Map<String, Object> productoDeLaSemana(int idUsuario) {
        List<Map<String, Object>> f = filas(SP_PRODUCTO, 4, null, idUsuario, null, null, null, null, null);
        return f.isEmpty() ? null : f.get(0);
    }

    public Map<String, Object> tomarProducto(int idUsuario, int idProducto, String usuario) {
        return unaFila(SP_PRODUCTO, 5, null, idUsuario, idProducto, null, null, null, usuario);
    }

    public Map<String, Object> anularProducto(int idToma, String usuario) {
        return unaFila(SP_PRODUCTO, 6, idToma, null, null, null, null, null, usuario);
    }

    public List<Map<String, Object>> bitacoraProductos(LocalDate desde, LocalDate hasta) {
        return filas(SP_PRODUCTO, 7, null, null, null, null, desde, hasta, null);
    }

    // ── Respuesta HTTP ──────────────────────────────────────────

    /** resultado 1 = 200; 0 = rechazo con motivo (400); otro = falla (500). */
    public static ResponseEntity<Map<String, Object>> respuesta(Map<String, Object> salida) {
        int resultado = salida.get("resultado") instanceof Number n ? n.intValue() : -1;

        if (resultado == 1) return ResponseEntity.ok(salida);
        if (resultado == 0) return ResponseEntity.badRequest().body(salida);
        return ResponseEntity.internalServerError().body(salida);
    }

    // ── Plomeria ────────────────────────────────────────────────

    private List<Map<String, Object>> filas(String sql, Object... parametros) {
        try (Connection conn = conexionJDBC.getConexion2();
             CallableStatement cs = conn.prepareCall(sql)) {

            for (int i = 0; i < parametros.length; i++) {
                enlazar(cs, i + 1, parametros[i]);
            }

            // Los procedimientos pueden hacer trabajo previo (tablas
            // temporales) antes de su unico SELECT: se busca el primer
            // conjunto de resultados.
            boolean hayResultados = cs.execute();
            while (true) {
                if (hayResultados) {
                    try (ResultSet rs = cs.getResultSet()) {
                        return mapear(rs);
                    }
                }
                if (cs.getUpdateCount() == -1) break;
                hayResultados = cs.getMoreResults();
            }
            return new ArrayList<>();

        } catch (SQLException e) {
            log.error("{} proceso {}: {}", sql, parametros.length > 0 ? parametros[0] : "?", e.getMessage());
            return new ArrayList<>();
        }
    }

    private Map<String, Object> unaFila(String sql, Object... parametros) {
        List<Map<String, Object>> f = filas(sql, parametros);
        if (!f.isEmpty()) return f.get(0);

        Map<String, Object> error = new LinkedHashMap<>();
        error.put("resultado", -1);
        error.put("mensaje", "La base no respondió. Intenta de nuevo.");
        return error;
    }

    private void enlazar(CallableStatement cs, int pos, Object valor) throws SQLException {
        if (valor == null) {
            cs.setNull(pos, Types.VARCHAR);
        } else if (valor instanceof Integer n) {
            cs.setInt(pos, n);
        } else if (valor instanceof LocalDate d) {
            cs.setString(pos, d.toString());          // AAAA-MM-DD, sin zona
        } else {
            String texto = valor.toString().trim();
            if (texto.isEmpty()) cs.setNull(pos, Types.VARCHAR);
            else                 cs.setString(pos, texto);
        }
    }

    private List<Map<String, Object>> mapear(ResultSet rs) throws SQLException {
        List<Map<String, Object>> salida = new ArrayList<>();
        if (rs == null) return salida;

        ResultSetMetaData meta = rs.getMetaData();
        int columnas = meta.getColumnCount();

        while (rs.next()) {
            Map<String, Object> fila = new LinkedHashMap<>();
            for (int i = 1; i <= columnas; i++) {
                fila.put(meta.getColumnLabel(i), rs.getObject(i));
            }
            salida.add(fila);
        }
        return salida;
    }
}
