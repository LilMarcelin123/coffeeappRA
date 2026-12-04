-- ═══════════════════════════════════════════════════════════════
-- Personal — El Rincon en las Arboledas
-- Fecha: 2026-12-04
--
-- Por que existe:
--   Cada empleado entra con su propia cuenta (rol 7, EMPLEADO) a ver
--   su horario de la semana, sus tareas del dia y sus faltas, a
--   checar entrada y salida, y a tomar su producto gratis de la
--   semana. Natalia lo arma todo desde Gestion → Personal.
--
-- Que hace este script:
--   1. Agrega el rol 7 EMPLEADO (si no existe).
--   2. Crea las tablas personal_* (no toca ninguna tabla existente).
--   3. Crea los procedimientos:
--        sp_personal_estado_rango   (apoyo: como queda cada dia)
--        sp_personal_horario        horario base, excepciones, festivos
--        sp_personal_tareas         tareas y su palomeo
--        sp_personal_checadas       entrada / salida
--        sp_personal_producto       producto gratis de la semana
--
-- Reglas:
--   · Hora de Mexico (produccion corre en UTC). El dia de negocio va
--     de 01:00 a 01:00, igual que caja y compras. La semana va de
--     lunes a domingo.
--   · resultado 1 = hecho · 0 = rechazo con motivo · -1 = falla.
--   · Fechas y horas salen como texto (AAAA-MM-DD, HH:MM): asi ni el
--     driver ni el navegador las recorren de zona.
--   · El producto gratis descuenta inventario con la receta de
--     "comer aqui" (renglones SIEMPRE + AQUI) SIN crear orden: no
--     aparece en ventas, cierres ni cocina. Anularlo lo devuelve.
--
-- Repetible: se puede correr dos veces sin error.
-- Ejecutar con el cliente de mysql (lleva DELIMITER).
-- Reversa: db/rollback/2026-12-04_revertir_personal.sql
-- ═══════════════════════════════════════════════════════════════


-- ── 1 · Rol ────────────────────────────────────────────────────
INSERT IGNORE INTO sys_roles_usuario (id_rol, rol, description)
VALUES (7, 'Empleado', 'Personal: horario, tareas y producto de la semana');

-- Si el 7 ya existia con otro nombre, avisa (no lo pisa).
SELECT IF(rol = 'Empleado', 'rol 7 = EMPLEADO',
          CONCAT('OJO: el rol 7 ya existia como ', rol, '. Revisar antes de seguir.')) AS aviso
FROM sys_roles_usuario WHERE id_rol = 7;


-- ── 2 · Tablas ─────────────────────────────────────────────────

-- Dias que trabaja normalmente (1 = lunes … 7 = domingo).
CREATE TABLE IF NOT EXISTS personal_horario_base (
    id_usuario    INT     NOT NULL,
    n_dia_semana  TINYINT NOT NULL,
    PRIMARY KEY (id_usuario, n_dia_semana),
    CONSTRAINT fk_phb_usuario FOREIGN KEY (id_usuario)
        REFERENCES sys_user (id) ON DELETE CASCADE,
    CONSTRAINT chk_phb_dia CHECK (n_dia_semana BETWEEN 1 AND 7)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Lo que cambia un dia concreto sobre el horario base.
CREATE TABLE IF NOT EXISTS personal_dia (
    id_usuario          INT          NOT NULL,
    d_fecha             DATE         NOT NULL,
    n_tipo              VARCHAR(12)  COLLATE utf8mb4_unicode_ci NOT NULL,
    n_nota              VARCHAR(200) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
    n_usuario_registra  VARCHAR(150) COLLATE utf8mb4_unicode_ci NOT NULL,
    t_registro          DATETIME     NOT NULL,              -- hora de Mexico
    PRIMARY KEY (id_usuario, d_fecha),
    KEY idx_pd_fecha (d_fecha),
    CONSTRAINT fk_pd_usuario FOREIGN KEY (id_usuario)
        REFERENCES sys_user (id) ON DELETE CASCADE,
    CONSTRAINT chk_pd_tipo CHECK (n_tipo IN ('TRABAJA','DESCANSA','FALTA','PERMISO','VACACIONES'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Festivos de toda la cafeteria.
CREATE TABLE IF NOT EXISTS personal_festivo (
    d_fecha             DATE         NOT NULL,
    n_nombre            VARCHAR(100) COLLATE utf8mb4_unicode_ci NOT NULL,
    n_usuario_registra  VARCHAR(150) COLLATE utf8mb4_unicode_ci NOT NULL,
    t_registro          DATETIME     NOT NULL,
    PRIMARY KEY (d_fecha)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Tareas. id_usuario NULL = todos los que trabajan ese dia.
--   UNA_VEZ  solo d_desde
--   DIARIA   todos los dias entre d_desde y d_hasta
--   DIAS     solo los dias de la semana de n_dias_semana ('2,4,6')
CREATE TABLE IF NOT EXISTS personal_tarea (
    id_tarea            INT          NOT NULL AUTO_INCREMENT,
    n_titulo            VARCHAR(150) COLLATE utf8mb4_unicode_ci NOT NULL,
    n_detalle           VARCHAR(400) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
    id_usuario          INT          DEFAULT NULL,
    n_repite            VARCHAR(8)   COLLATE utf8mb4_unicode_ci NOT NULL,
    n_dias_semana       VARCHAR(20)  COLLATE utf8mb4_unicode_ci DEFAULT NULL,
    d_desde             DATE         NOT NULL,
    d_hasta             DATE         DEFAULT NULL,           -- NULL = sin fin
    f_activo            INT          NOT NULL DEFAULT 1,
    n_usuario_registra  VARCHAR(150) COLLATE utf8mb4_unicode_ci NOT NULL,
    t_registro          DATETIME     NOT NULL,
    PRIMARY KEY (id_tarea),
    KEY idx_pt_usuario (id_usuario),
    CONSTRAINT fk_pt_usuario FOREIGN KEY (id_usuario)
        REFERENCES sys_user (id) ON DELETE CASCADE,
    CONSTRAINT chk_pt_repite CHECK (n_repite IN ('UNA_VEZ','DIARIA','DIAS'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

CREATE TABLE IF NOT EXISTS personal_tarea_hecha (
    id_tarea    INT      NOT NULL,
    id_usuario  INT      NOT NULL,
    d_fecha     DATE     NOT NULL,
    t_hecha     DATETIME NOT NULL,
    PRIMARY KEY (id_tarea, id_usuario, d_fecha),
    KEY idx_pth_fecha (d_fecha),
    CONSTRAINT fk_pth_tarea FOREIGN KEY (id_tarea)
        REFERENCES personal_tarea (id_tarea) ON DELETE CASCADE,
    CONSTRAINT fk_pth_usuario FOREIGN KEY (id_usuario)
        REFERENCES sys_user (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Checadas. Sin FK a sys_user: es historial y se conserva aunque
-- se borre la cuenta (por eso guarda el nombre).
CREATE TABLE IF NOT EXISTS personal_checada (
    id_checada          INT          NOT NULL AUTO_INCREMENT,
    id_usuario          INT          NOT NULL,
    n_empleado          VARCHAR(255) COLLATE utf8mb4_unicode_ci NOT NULL,
    d_dia_negocio       DATE         NOT NULL,
    n_tipo              VARCHAR(8)   COLLATE utf8mb4_unicode_ci NOT NULL,
    t_hora              DATETIME     NOT NULL,               -- hora de Mexico
    n_origen            VARCHAR(10)  COLLATE utf8mb4_unicode_ci NOT NULL,  -- EMPLEADO | ADMIN
    n_nota              VARCHAR(200) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
    n_usuario_registra  VARCHAR(150) COLLATE utf8mb4_unicode_ci NOT NULL,
    t_registro          DATETIME     NOT NULL,
    f_activo            INT          NOT NULL DEFAULT 1,     -- 0 = anulada
    t_anulada           DATETIME     DEFAULT NULL,
    n_usuario_anula     VARCHAR(150) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
    PRIMARY KEY (id_checada),
    KEY idx_pc_usuario_dia (id_usuario, d_dia_negocio),
    KEY idx_pc_dia (d_dia_negocio),
    CONSTRAINT chk_pc_tipo   CHECK (n_tipo IN ('ENTRADA','SALIDA')),
    CONSTRAINT chk_pc_origen CHECK (n_origen IN ('EMPLEADO','ADMIN'))
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Productos que NO se pueden tomar gratis. Vacia = todos permitidos.
CREATE TABLE IF NOT EXISTS personal_producto_excluido (
    id_producto  INT NOT NULL,
    PRIMARY KEY (id_producto),
    CONSTRAINT fk_ppe_producto FOREIGN KEY (id_producto)
        REFERENCES producto (id_producto) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Producto gratis tomado. Uno activo por persona y semana: lo
-- asegura el UNIQUE sobre u_activo (NULL cuando esta anulado).
CREATE TABLE IF NOT EXISTS personal_producto_gratis (
    id_toma             INT          NOT NULL AUTO_INCREMENT,
    id_usuario          INT          NOT NULL,
    n_empleado          VARCHAR(255) COLLATE utf8mb4_unicode_ci NOT NULL,
    d_semana            DATE         NOT NULL,               -- lunes de esa semana
    d_dia_negocio       DATE         NOT NULL,
    id_producto         INT          NOT NULL,
    n_producto          VARCHAR(150) COLLATE utf8mb4_unicode_ci NOT NULL,
    t_hora              DATETIME     NOT NULL,               -- hora de Mexico
    n_usuario_registra  VARCHAR(150) COLLATE utf8mb4_unicode_ci NOT NULL,
    f_activo            INT          NOT NULL DEFAULT 1,
    t_anulado           DATETIME     DEFAULT NULL,
    n_usuario_anula     VARCHAR(150) COLLATE utf8mb4_unicode_ci DEFAULT NULL,
    u_activo            INT GENERATED ALWAYS AS (IF(f_activo = 1, id_usuario, NULL)) STORED,
    PRIMARY KEY (id_toma),
    UNIQUE KEY uq_ppg_semana (u_activo, d_semana),
    KEY idx_ppg_semana (d_semana),
    KEY idx_ppg_usuario (id_usuario)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;

-- Lo que cada toma desconto de verdad (aunque haya topado en 0),
-- para devolver exactamente eso si se anula.
CREATE TABLE IF NOT EXISTS personal_producto_gratis_insumo (
    id_toma       INT           NOT NULL,
    id_insumo     INT           NOT NULL,
    p_descontado  DECIMAL(12,3) NOT NULL,
    PRIMARY KEY (id_toma, id_insumo),
    CONSTRAINT fk_ppgi_toma FOREIGN KEY (id_toma)
        REFERENCES personal_producto_gratis (id_toma) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;


DELIMITER ;;

-- ═══════════════════════════════════════════════════════════════
-- sp_personal_estado_rango (apoyo)
--
-- Llena la tabla temporal tmp_personal_estado con como queda cada
-- dia de cada empleado en el rango. Prioridad:
--   excepcion del dia > festivo > horario base > descansa
-- p_id_usuario NULL = todos los empleados (rol 7).
-- ═══════════════════════════════════════════════════════════════
DROP PROCEDURE IF EXISTS sp_personal_estado_rango;;

CREATE PROCEDURE sp_personal_estado_rango(
    IN p_desde      DATE,
    IN p_hasta      DATE,
    IN p_id_usuario INT
)
BEGIN
    DROP TEMPORARY TABLE IF EXISTS tmp_personal_estado;
    CREATE TEMPORARY TABLE tmp_personal_estado (
        id_usuario   INT          NOT NULL,
        d_fecha      DATE         NOT NULL,
        f_base       INT          NOT NULL,
        n_excepcion  VARCHAR(12)  COLLATE utf8mb4_unicode_ci NULL,
        n_nota       VARCHAR(200) COLLATE utf8mb4_unicode_ci NULL,
        n_festivo    VARCHAR(100) COLLATE utf8mb4_unicode_ci NULL,
        n_estado     VARCHAR(12)  COLLATE utf8mb4_unicode_ci NOT NULL,
        PRIMARY KEY (id_usuario, d_fecha)
    ) ENGINE=MEMORY;

    INSERT INTO tmp_personal_estado
    WITH RECURSIVE dias (d) AS (
        SELECT p_desde
        UNION ALL
        SELECT d + INTERVAL 1 DAY FROM dias WHERE d < p_hasta
    )
    SELECT u.id,
           dias.d,
           IF(b.id_usuario IS NULL, 0, 1),
           e.n_tipo,
           e.n_nota,
           f.n_nombre,
           CASE
               WHEN e.n_tipo     IS NOT NULL THEN e.n_tipo
               WHEN f.d_fecha    IS NOT NULL THEN 'FESTIVO'
               WHEN b.id_usuario IS NOT NULL THEN 'TRABAJA'
               ELSE 'DESCANSA'
           END
    FROM sys_user u
    CROSS JOIN dias
    LEFT JOIN personal_horario_base b
           ON b.id_usuario = u.id AND b.n_dia_semana = WEEKDAY(dias.d) + 1
    LEFT JOIN personal_dia e
           ON e.id_usuario = u.id AND e.d_fecha = dias.d
    LEFT JOIN personal_festivo f
           ON f.d_fecha = dias.d
    WHERE (p_id_usuario IS NULL AND u.id_rol = 7)
       OR u.id = p_id_usuario;
END ;;


-- ═══════════════════════════════════════════════════════════════
-- sp_personal_horario
--
--   1 = semana armada (pa_fecha: cualquier dia de la semana;
--       pa_id_usuario NULL = todos). Una fila por persona y dia.
--   2 = horario base de una persona
--   3 = guardar horario base (pa_texto = '1,2,3,5')
--   4 = marcar el dia de una persona (pa_tipo, pa_texto = nota)
--   5 = quitar lo marcado ese dia (vuelve al horario base)
--   6 = marcar festivo (pa_fecha, pa_texto = nombre)
--   7 = quitar festivo
--   8 = empleados (rol 7)
--   9 = faltas, permisos y vacaciones de una persona desde pa_fecha
--  10 = festivos de la semana de pa_fecha
-- ═══════════════════════════════════════════════════════════════
DROP PROCEDURE IF EXISTS sp_personal_horario;;

CREATE PROCEDURE sp_personal_horario(
    IN pa_proceso    TINYINT,
    IN pa_id_usuario INT,
    IN pa_fecha      DATE,
    IN pa_tipo       VARCHAR(12),
    IN pa_texto      VARCHAR(200),
    IN pa_usuario    VARCHAR(150)
)
BEGIN
    DECLARE v_ahora  DATETIME;
    DECLARE v_hoy    DATE;
    DECLARE v_lunes  DATE;
    DECLARE v_tipo   VARCHAR(12);
    DECLARE v_texto  VARCHAR(200);
    DECLARE v_dia    INT;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        SELECT -1 AS resultado, 'Error interno en horarios' AS mensaje;
    END;

    SET v_ahora = CONVERT_TZ(NOW(), 'UTC', 'America/Mexico_City');
    SET v_hoy   = DATE(v_ahora - INTERVAL 1 HOUR);
    SET v_lunes = COALESCE(pa_fecha, v_hoy) - INTERVAL WEEKDAY(COALESCE(pa_fecha, v_hoy)) DAY;
    SET v_texto = NULLIF(TRIM(pa_texto), '');

    -- ── 1 · Semana armada ──────────────────────────────────────
    IF pa_proceso = 1 THEN

        CALL sp_personal_estado_rango(v_lunes, v_lunes + INTERVAL 6 DAY, pa_id_usuario);

        SELECT t.id_usuario,
               u.username                                    AS n_empleado,
               DATE_FORMAT(t.d_fecha, '%Y-%m-%d')            AS d_fecha,
               WEEKDAY(t.d_fecha) + 1                        AS n_dia_semana,
               t.f_base,
               t.n_excepcion,
               t.n_nota,
               t.n_festivo,
               t.n_estado,
               DATE_FORMAT(c.entrada, '%H:%i')               AS h_entrada,
               DATE_FORMAT(c.salida,  '%H:%i')               AS h_salida,
               COALESCE(c.n, 0)                              AS n_checadas,
               IF(t.d_fecha = v_hoy, 1, 0)                   AS f_hoy,
               IF(t.n_estado = 'TRABAJA' AND COALESCE(c.n, 0) = 0
                  AND t.d_fecha <= v_hoy, 1, 0)              AS f_sin_checar
        FROM tmp_personal_estado t
        JOIN sys_user u ON u.id = t.id_usuario
        LEFT JOIN (
            SELECT id_usuario, d_dia_negocio,
                   MIN(IF(n_tipo = 'ENTRADA', t_hora, NULL)) AS entrada,
                   MAX(IF(n_tipo = 'SALIDA',  t_hora, NULL)) AS salida,
                   COUNT(*)                                  AS n
            FROM personal_checada
            WHERE f_activo = 1
              AND d_dia_negocio BETWEEN v_lunes AND v_lunes + INTERVAL 6 DAY
            GROUP BY id_usuario, d_dia_negocio
        ) c ON c.id_usuario = t.id_usuario AND c.d_dia_negocio = t.d_fecha
        ORDER BY u.username, t.d_fecha;

        DROP TEMPORARY TABLE IF EXISTS tmp_personal_estado;

    -- ── 2 · Horario base ───────────────────────────────────────
    ELSEIF pa_proceso = 2 THEN

        SELECT n_dia_semana
        FROM personal_horario_base
        WHERE id_usuario = pa_id_usuario
        ORDER BY n_dia_semana;

    -- ── 3 · Guardar horario base ───────────────────────────────
    ELSEIF pa_proceso = 3 THEN

        IF NOT EXISTS (SELECT 1 FROM sys_user WHERE id = pa_id_usuario AND id_rol = 7) THEN
            SELECT 0 AS resultado, 'Esa persona no tiene el rol Empleado.' AS mensaje;
        ELSE
            START TRANSACTION;
            DELETE FROM personal_horario_base WHERE id_usuario = pa_id_usuario;
            SET v_dia = 1;
            WHILE v_dia <= 7 DO
                IF FIND_IN_SET(v_dia, REPLACE(COALESCE(v_texto, ''), ' ', '')) > 0 THEN
                    INSERT INTO personal_horario_base (id_usuario, n_dia_semana)
                    VALUES (pa_id_usuario, v_dia);
                END IF;
                SET v_dia = v_dia + 1;
            END WHILE;
            COMMIT;
            SELECT 1 AS resultado, 'Horario guardado.' AS mensaje;
        END IF;

    -- ── 4 · Marcar el dia de una persona ───────────────────────
    ELSEIF pa_proceso = 4 THEN

        SET v_tipo = UPPER(TRIM(COALESCE(pa_tipo, '')));

        IF NOT EXISTS (SELECT 1 FROM sys_user WHERE id = pa_id_usuario AND id_rol = 7) THEN
            SELECT 0 AS resultado, 'Esa persona no tiene el rol Empleado.' AS mensaje;
        ELSEIF pa_fecha IS NULL THEN
            SELECT 0 AS resultado, 'Falta la fecha.' AS mensaje;
        ELSEIF v_tipo NOT IN ('TRABAJA','DESCANSA','FALTA','PERMISO','VACACIONES') THEN
            SELECT 0 AS resultado, 'Elige qué pasa ese día.' AS mensaje;
        ELSE
            INSERT INTO personal_dia (id_usuario, d_fecha, n_tipo, n_nota,
                                      n_usuario_registra, t_registro)
            VALUES (pa_id_usuario, pa_fecha, v_tipo, v_texto, pa_usuario, v_ahora)
            ON DUPLICATE KEY UPDATE
                n_tipo = VALUES(n_tipo),
                n_nota = VALUES(n_nota),
                n_usuario_registra = VALUES(n_usuario_registra),
                t_registro = VALUES(t_registro);
            SELECT 1 AS resultado, 'Día marcado.' AS mensaje;
        END IF;

    -- ── 5 · Quitar lo marcado ──────────────────────────────────
    ELSEIF pa_proceso = 5 THEN

        DELETE FROM personal_dia WHERE id_usuario = pa_id_usuario AND d_fecha = pa_fecha;
        SELECT 1 AS resultado, 'El día vuelve a su horario normal.' AS mensaje;

    -- ── 6 · Marcar festivo ─────────────────────────────────────
    ELSEIF pa_proceso = 6 THEN

        IF pa_fecha IS NULL THEN
            SELECT 0 AS resultado, 'Falta la fecha.' AS mensaje;
        ELSE
            INSERT INTO personal_festivo (d_fecha, n_nombre, n_usuario_registra, t_registro)
            VALUES (pa_fecha, COALESCE(v_texto, 'Festivo'), pa_usuario, v_ahora)
            ON DUPLICATE KEY UPDATE
                n_nombre = VALUES(n_nombre),
                n_usuario_registra = VALUES(n_usuario_registra),
                t_registro = VALUES(t_registro);
            SELECT 1 AS resultado, 'Festivo marcado.' AS mensaje;
        END IF;

    -- ── 7 · Quitar festivo ─────────────────────────────────────
    ELSEIF pa_proceso = 7 THEN

        DELETE FROM personal_festivo WHERE d_fecha = pa_fecha;
        SELECT 1 AS resultado, 'Festivo quitado.' AS mensaje;

    -- ── 8 · Empleados ──────────────────────────────────────────
    ELSEIF pa_proceso = 8 THEN

        SELECT u.id AS id_usuario, u.username AS n_empleado,
               (SELECT GROUP_CONCAT(b.n_dia_semana ORDER BY b.n_dia_semana)
                FROM personal_horario_base b WHERE b.id_usuario = u.id) AS n_dias_base
        FROM sys_user u
        WHERE u.id_rol = 7
        ORDER BY u.username;

    -- ── 9 · Faltas, permisos y vacaciones de una persona ───────
    ELSEIF pa_proceso = 9 THEN

        SELECT DATE_FORMAT(d_fecha, '%Y-%m-%d') AS d_fecha, n_tipo, n_nota
        FROM personal_dia
        WHERE id_usuario = pa_id_usuario
          AND n_tipo IN ('FALTA','PERMISO','VACACIONES')
          AND d_fecha >= COALESCE(pa_fecha, v_hoy - INTERVAL 56 DAY)
        ORDER BY d_fecha DESC;

    -- ── 10 · Festivos de la semana ─────────────────────────────
    ELSEIF pa_proceso = 10 THEN

        SELECT DATE_FORMAT(d_fecha, '%Y-%m-%d') AS d_fecha, n_nombre
        FROM personal_festivo
        WHERE d_fecha BETWEEN v_lunes AND v_lunes + INTERVAL 6 DAY
        ORDER BY d_fecha;

    END IF;
END ;;


-- ═══════════════════════════════════════════════════════════════
-- sp_personal_tareas
--
--   1 = tareas activas (catalogo del admin)
--   2 = alta
--   3 = edicion (pa_id_tarea)
--   4 = baja (pa_id_tarea)
--   5 = tareas de una persona en una fecha, con su palomeo
--   6 = palomear (pa_id_tarea, pa_id_usuario, pa_fecha)
--   7 = quitar palomeo
--   8 = avance del dia: cada tarea por cada persona a la que le toca
--
-- A quien le toca una tarea en una fecha:
--   · para todos (id_usuario NULL): a los empleados que ese dia
--     TRABAJAN segun su horario.
--   · asignada a una persona: a ella, los dias que trabaja; si es
--     de UNA_VEZ, ese dia aunque descanse (la fecha la eligio el
--     admin a proposito).
-- ═══════════════════════════════════════════════════════════════
DROP PROCEDURE IF EXISTS sp_personal_tareas;;

CREATE PROCEDURE sp_personal_tareas(
    IN pa_proceso    TINYINT,
    IN pa_id_tarea   INT,
    IN pa_id_usuario INT,
    IN pa_fecha      DATE,
    IN pa_titulo     VARCHAR(150),
    IN pa_detalle    VARCHAR(400),
    IN pa_repite     VARCHAR(8),
    IN pa_dias       VARCHAR(20),
    IN pa_desde      DATE,
    IN pa_hasta      DATE,
    IN pa_usuario    VARCHAR(150)
)
BEGIN
    DECLARE v_ahora   DATETIME;
    DECLARE v_hoy     DATE;
    DECLARE v_fecha   DATE;
    DECLARE v_titulo  VARCHAR(150);
    DECLARE v_detalle VARCHAR(400);
    DECLARE v_repite  VARCHAR(8);
    DECLARE v_dias    VARCHAR(20);
    DECLARE v_desde   DATE;
    DECLARE v_le_toca INT DEFAULT 0;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        DROP TEMPORARY TABLE IF EXISTS tmp_personal_estado;
        SELECT -1 AS resultado, 'Error interno en tareas' AS mensaje;
    END;

    SET v_ahora = CONVERT_TZ(NOW(), 'UTC', 'America/Mexico_City');
    SET v_hoy   = DATE(v_ahora - INTERVAL 1 HOUR);
    SET v_fecha = COALESCE(pa_fecha, v_hoy);

    -- ── 1 · Catalogo ───────────────────────────────────────────
    IF pa_proceso = 1 THEN

        SELECT t.id_tarea, t.n_titulo, t.n_detalle, t.id_usuario,
               u.username                                   AS n_empleado,
               t.n_repite, t.n_dias_semana,
               DATE_FORMAT(t.d_desde, '%Y-%m-%d')           AS d_desde,
               DATE_FORMAT(t.d_hasta, '%Y-%m-%d')           AS d_hasta,
               IF(t.d_hasta IS NOT NULL AND t.d_hasta < v_hoy, 1, 0) AS f_vencida
        FROM personal_tarea t
        LEFT JOIN sys_user u ON u.id = t.id_usuario
        WHERE t.f_activo = 1
        ORDER BY f_vencida, t.n_titulo;

    -- ── 2 y 3 · Alta y edicion ─────────────────────────────────
    ELSEIF pa_proceso IN (2, 3) THEN

        SET v_titulo  = NULLIF(TRIM(pa_titulo), '');
        SET v_detalle = NULLIF(TRIM(pa_detalle), '');
        SET v_repite  = UPPER(TRIM(COALESCE(pa_repite, '')));
        SET v_dias    = NULLIF(REPLACE(TRIM(COALESCE(pa_dias, '')), ' ', ''), '');
        SET v_desde   = COALESCE(pa_desde, v_hoy);

        IF v_titulo IS NULL THEN
            SELECT 0 AS resultado, 'Escribe la tarea.' AS mensaje;
        ELSEIF v_repite NOT IN ('UNA_VEZ','DIARIA','DIAS') THEN
            SELECT 0 AS resultado, 'Elige cada cuándo se repite.' AS mensaje;
        ELSEIF v_repite = 'DIAS' AND v_dias IS NULL THEN
            SELECT 0 AS resultado, 'Elige al menos un día de la semana.' AS mensaje;
        ELSEIF v_repite = 'DIAS' AND v_dias NOT REGEXP '^[1-7](,[1-7])*$' THEN
            SELECT 0 AS resultado, 'Los días de la semana no son válidos.' AS mensaje;
        ELSEIF pa_hasta IS NOT NULL AND pa_hasta < v_desde THEN
            SELECT 0 AS resultado, 'La fecha final es antes de la inicial.' AS mensaje;
        ELSEIF pa_id_usuario IS NOT NULL
               AND NOT EXISTS (SELECT 1 FROM sys_user WHERE id = pa_id_usuario AND id_rol = 7) THEN
            SELECT 0 AS resultado, 'Esa persona no tiene el rol Empleado.' AS mensaje;
        ELSEIF pa_proceso = 3
               AND NOT EXISTS (SELECT 1 FROM personal_tarea WHERE id_tarea = pa_id_tarea AND f_activo = 1) THEN
            SELECT 0 AS resultado, 'La tarea ya no existe.' AS mensaje;
        ELSE
            IF v_repite <> 'DIAS' THEN SET v_dias = NULL; END IF;

            IF pa_proceso = 2 THEN
                INSERT INTO personal_tarea (n_titulo, n_detalle, id_usuario, n_repite,
                                            n_dias_semana, d_desde, d_hasta,
                                            n_usuario_registra, t_registro)
                VALUES (v_titulo, v_detalle, pa_id_usuario, v_repite, v_dias, v_desde,
                        IF(v_repite = 'UNA_VEZ', v_desde, pa_hasta),
                        pa_usuario, v_ahora);
                SELECT 1 AS resultado, 'Tarea agregada.' AS mensaje,
                       LAST_INSERT_ID() AS id_tarea;
            ELSE
                UPDATE personal_tarea
                SET n_titulo = v_titulo, n_detalle = v_detalle, id_usuario = pa_id_usuario,
                    n_repite = v_repite, n_dias_semana = v_dias, d_desde = v_desde,
                    d_hasta = IF(v_repite = 'UNA_VEZ', v_desde, pa_hasta)
                WHERE id_tarea = pa_id_tarea;
                SELECT 1 AS resultado, 'Tarea actualizada.' AS mensaje,
                       pa_id_tarea AS id_tarea;
            END IF;
        END IF;

    -- ── 4 · Baja ───────────────────────────────────────────────
    ELSEIF pa_proceso = 4 THEN

        UPDATE personal_tarea SET f_activo = 0 WHERE id_tarea = pa_id_tarea;
        SELECT 1 AS resultado, 'Tarea quitada.' AS mensaje;

    -- ── 5 · Tareas de una persona en una fecha ─────────────────
    ELSEIF pa_proceso = 5 THEN

        CALL sp_personal_estado_rango(v_fecha, v_fecha, pa_id_usuario);

        SELECT t.id_tarea, t.n_titulo, t.n_detalle,
               IF(t.id_usuario IS NULL, 0, 1)            AS f_personal,
               IF(h.id_tarea IS NULL, 0, 1)              AS f_hecha,
               DATE_FORMAT(h.t_hecha, '%H:%i')           AS h_hecha
        FROM personal_tarea t
        JOIN tmp_personal_estado e ON e.id_usuario = pa_id_usuario AND e.d_fecha = v_fecha
        LEFT JOIN personal_tarea_hecha h
               ON h.id_tarea = t.id_tarea AND h.id_usuario = pa_id_usuario AND h.d_fecha = v_fecha
        WHERE t.f_activo = 1
          AND v_fecha >= t.d_desde
          AND (t.d_hasta IS NULL OR v_fecha <= t.d_hasta)
          AND (t.n_repite <> 'DIAS' OR FIND_IN_SET(WEEKDAY(v_fecha) + 1, t.n_dias_semana) > 0)
          AND (t.id_usuario IS NULL OR t.id_usuario = pa_id_usuario)
          AND (e.n_estado = 'TRABAJA'
               OR (t.id_usuario IS NOT NULL AND t.n_repite = 'UNA_VEZ'))
        ORDER BY f_hecha, t.n_titulo;

        DROP TEMPORARY TABLE IF EXISTS tmp_personal_estado;

    -- ── 6 y 7 · Palomear y quitar palomeo ──────────────────────
    ELSEIF pa_proceso IN (6, 7) THEN

        CALL sp_personal_estado_rango(v_fecha, v_fecha, pa_id_usuario);

        SELECT COUNT(*) INTO v_le_toca
        FROM personal_tarea t
        JOIN tmp_personal_estado e ON e.id_usuario = pa_id_usuario AND e.d_fecha = v_fecha
        WHERE t.id_tarea = pa_id_tarea
          AND t.f_activo = 1
          AND v_fecha >= t.d_desde
          AND (t.d_hasta IS NULL OR v_fecha <= t.d_hasta)
          AND (t.n_repite <> 'DIAS' OR FIND_IN_SET(WEEKDAY(v_fecha) + 1, t.n_dias_semana) > 0)
          AND (t.id_usuario IS NULL OR t.id_usuario = pa_id_usuario)
          AND (e.n_estado = 'TRABAJA'
               OR (t.id_usuario IS NOT NULL AND t.n_repite = 'UNA_VEZ'));

        DROP TEMPORARY TABLE IF EXISTS tmp_personal_estado;

        IF v_le_toca = 0 THEN
            SELECT 0 AS resultado, 'Esa tarea no te toca hoy.' AS mensaje;
        ELSEIF pa_proceso = 6 THEN
            INSERT IGNORE INTO personal_tarea_hecha (id_tarea, id_usuario, d_fecha, t_hecha)
            VALUES (pa_id_tarea, pa_id_usuario, v_fecha, v_ahora);
            SELECT 1 AS resultado, 'Tarea hecha.' AS mensaje,
                   DATE_FORMAT(v_ahora, '%H:%i') AS h_hecha;
        ELSE
            DELETE FROM personal_tarea_hecha
            WHERE id_tarea = pa_id_tarea AND id_usuario = pa_id_usuario AND d_fecha = v_fecha;
            SELECT 1 AS resultado, 'Tarea pendiente otra vez.' AS mensaje;
        END IF;

    -- ── 8 · Avance del dia ─────────────────────────────────────
    ELSEIF pa_proceso = 8 THEN

        CALL sp_personal_estado_rango(v_fecha, v_fecha, NULL);

        SELECT t.id_tarea, t.n_titulo,
               IF(t.id_usuario IS NULL, 0, 1)            AS f_personal,
               e.id_usuario,
               u.username                                AS n_empleado,
               IF(h.id_tarea IS NULL, 0, 1)              AS f_hecha,
               DATE_FORMAT(h.t_hecha, '%H:%i')           AS h_hecha
        FROM personal_tarea t
        JOIN tmp_personal_estado e
          ON e.d_fecha = v_fecha
         AND (t.id_usuario IS NULL OR t.id_usuario = e.id_usuario)
         AND (e.n_estado = 'TRABAJA'
              OR (t.id_usuario IS NOT NULL AND t.n_repite = 'UNA_VEZ'))
        JOIN sys_user u ON u.id = e.id_usuario
        LEFT JOIN personal_tarea_hecha h
               ON h.id_tarea = t.id_tarea AND h.id_usuario = e.id_usuario AND h.d_fecha = v_fecha
        WHERE t.f_activo = 1
          AND v_fecha >= t.d_desde
          AND (t.d_hasta IS NULL OR v_fecha <= t.d_hasta)
          AND (t.n_repite <> 'DIAS' OR FIND_IN_SET(WEEKDAY(v_fecha) + 1, t.n_dias_semana) > 0)
        ORDER BY t.n_titulo, u.username;

        DROP TEMPORARY TABLE IF EXISTS tmp_personal_estado;

    END IF;
END ;;


-- ═══════════════════════════════════════════════════════════════
-- sp_personal_checadas
--
--   1 = checar (el empleado; pa_tipo = lo que cree que sigue, para
--       que un doble toque no meta dos entradas)
--   2 = checadas de hoy de una persona
--   3 = bitacora por rango (pa_id_usuario NULL = todos)
--   4 = alta manual del admin (pa_hora en hora de Mexico + nota)
--   5 = anular una checada (admin, con nota)
-- ═══════════════════════════════════════════════════════════════
DROP PROCEDURE IF EXISTS sp_personal_checadas;;

CREATE PROCEDURE sp_personal_checadas(
    IN pa_proceso    TINYINT,
    IN pa_id         INT,
    IN pa_id_usuario INT,
    IN pa_tipo       VARCHAR(8),
    IN pa_hora       VARCHAR(19),
    IN pa_desde      DATE,
    IN pa_hasta      DATE,
    IN pa_nota       VARCHAR(200),
    IN pa_usuario    VARCHAR(150)
)
BEGIN
    DECLARE v_ahora    DATETIME;
    DECLARE v_hoy      DATE;
    DECLARE v_tipo     VARCHAR(8);
    DECLARE v_ultimo   VARCHAR(8);
    DECLARE v_ult_hora DATETIME;
    DECLARE v_nombre   VARCHAR(255);
    DECLARE v_hora     DATETIME;
    DECLARE v_nota     VARCHAR(200);

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        SELECT -1 AS resultado, 'Error interno en checadas' AS mensaje;
    END;

    SET v_ahora = CONVERT_TZ(NOW(), 'UTC', 'America/Mexico_City');
    SET v_hoy   = DATE(v_ahora - INTERVAL 1 HOUR);
    SET v_tipo  = UPPER(TRIM(COALESCE(pa_tipo, '')));
    SET v_nota  = NULLIF(TRIM(pa_nota), '');

    -- ── 1 · Checar ─────────────────────────────────────────────
    IF pa_proceso = 1 THEN

        START TRANSACTION;

        -- Serializa: dos toques seguidos no pasan juntos.
        SELECT username INTO v_nombre FROM sys_user WHERE id = pa_id_usuario FOR UPDATE;

        SELECT n_tipo, t_hora INTO v_ultimo, v_ult_hora
        FROM personal_checada
        WHERE id_usuario = pa_id_usuario AND d_dia_negocio = v_hoy AND f_activo = 1
        ORDER BY t_hora DESC, id_checada DESC
        LIMIT 1;

        IF v_tipo NOT IN ('ENTRADA','SALIDA') THEN
            ROLLBACK;
            SELECT 0 AS resultado, 'No se entendió si es entrada o salida.' AS mensaje;
        ELSEIF v_tipo = 'ENTRADA' AND v_ultimo = 'ENTRADA' THEN
            ROLLBACK;
            SELECT 0 AS resultado,
                   CONCAT('Ya checaste entrada a las ', DATE_FORMAT(v_ult_hora, '%H:%i'),
                          '. Lo que sigue es tu salida.') AS mensaje;
        ELSEIF v_tipo = 'SALIDA' AND COALESCE(v_ultimo, 'SALIDA') = 'SALIDA' THEN
            ROLLBACK;
            SELECT 0 AS resultado, 'Primero checa tu entrada.' AS mensaje;
        ELSE
            INSERT INTO personal_checada (id_usuario, n_empleado, d_dia_negocio, n_tipo,
                                          t_hora, n_origen, n_usuario_registra, t_registro)
            VALUES (pa_id_usuario, v_nombre, v_hoy, v_tipo,
                    v_ahora, 'EMPLEADO', pa_usuario, v_ahora);
            COMMIT;
            SELECT 1 AS resultado,
                   CONCAT(IF(v_tipo = 'ENTRADA', 'Entrada', 'Salida'),
                          ' registrada a las ', DATE_FORMAT(v_ahora, '%H:%i'), '.') AS mensaje,
                   DATE_FORMAT(v_ahora, '%H:%i') AS h_hora;
        END IF;

    -- ── 2 · Checadas de hoy ────────────────────────────────────
    ELSEIF pa_proceso = 2 THEN

        SELECT id_checada, n_tipo, DATE_FORMAT(t_hora, '%H:%i') AS h_hora, n_origen
        FROM personal_checada
        WHERE id_usuario = pa_id_usuario AND d_dia_negocio = v_hoy AND f_activo = 1
        ORDER BY t_hora, id_checada;

    -- ── 3 · Bitacora ───────────────────────────────────────────
    ELSEIF pa_proceso = 3 THEN

        SELECT id_checada, id_usuario, n_empleado,
               DATE_FORMAT(d_dia_negocio, '%Y-%m-%d')     AS d_dia,
               n_tipo,
               DATE_FORMAT(t_hora, '%H:%i')               AS h_hora,
               n_origen, n_nota, n_usuario_registra,
               f_activo, n_usuario_anula,
               DATE_FORMAT(t_anulada, '%Y-%m-%d %H:%i')   AS t_anulada
        FROM personal_checada
        WHERE d_dia_negocio BETWEEN COALESCE(pa_desde, v_hoy) AND COALESCE(pa_hasta, v_hoy)
          AND (pa_id_usuario IS NULL OR id_usuario = pa_id_usuario)
        ORDER BY d_dia_negocio DESC, n_empleado, t_hora, id_checada;

    -- ── 4 · Alta manual del admin ──────────────────────────────
    ELSEIF pa_proceso = 4 THEN

        SET v_hora = STR_TO_DATE(REPLACE(TRIM(COALESCE(pa_hora, '')), 'T', ' '), '%Y-%m-%d %H:%i');

        SELECT username INTO v_nombre FROM sys_user WHERE id = pa_id_usuario AND id_rol = 7;

        IF v_nombre IS NULL THEN
            SELECT 0 AS resultado, 'Esa persona no tiene el rol Empleado.' AS mensaje;
        ELSEIF v_tipo NOT IN ('ENTRADA','SALIDA') THEN
            SELECT 0 AS resultado, 'Elige entrada o salida.' AS mensaje;
        ELSEIF v_hora IS NULL THEN
            SELECT 0 AS resultado, 'Escribe la fecha y la hora.' AS mensaje;
        ELSEIF v_hora > v_ahora THEN
            SELECT 0 AS resultado, 'La hora no puede ser en el futuro.' AS mensaje;
        ELSEIF v_nota IS NULL THEN
            SELECT 0 AS resultado, 'Escribe por qué se corrige (queda en la bitácora).' AS mensaje;
        ELSE
            INSERT INTO personal_checada (id_usuario, n_empleado, d_dia_negocio, n_tipo,
                                          t_hora, n_origen, n_nota, n_usuario_registra, t_registro)
            VALUES (pa_id_usuario, v_nombre, DATE(v_hora - INTERVAL 1 HOUR), v_tipo,
                    v_hora, 'ADMIN', v_nota, pa_usuario, v_ahora);
            SELECT 1 AS resultado, 'Checada agregada.' AS mensaje;
        END IF;

    -- ── 5 · Anular ─────────────────────────────────────────────
    ELSEIF pa_proceso = 5 THEN

        IF v_nota IS NULL THEN
            SELECT 0 AS resultado, 'Escribe por qué se anula (queda en la bitácora).' AS mensaje;
        ELSEIF NOT EXISTS (SELECT 1 FROM personal_checada WHERE id_checada = pa_id AND f_activo = 1) THEN
            SELECT 0 AS resultado, 'Esa checada ya estaba anulada.' AS mensaje;
        ELSE
            UPDATE personal_checada
            SET f_activo = 0, t_anulada = v_ahora, n_usuario_anula = pa_usuario,
                n_nota = LEFT(CONCAT_WS(' · ', n_nota, CONCAT('Anulada: ', v_nota)), 200)
            WHERE id_checada = pa_id;
            SELECT 1 AS resultado, 'Checada anulada.' AS mensaje;
        END IF;

    END IF;
END ;;


-- ═══════════════════════════════════════════════════════════════
-- sp_personal_producto
--
--   1 = catalogo para el admin, con su marca de permitido
--   2 = guardar los NO permitidos (pa_texto = '12,40,41'; reemplaza)
--   3 = permitidos para el empleado
--   4 = producto de la semana de una persona (0 o 1 fila)
--   5 = tomar (pa_id_usuario, pa_id_producto). Descuenta la receta
--       de comer aqui.
--   6 = anular una toma (pa_id). Devuelve el inventario.
--   7 = bitacora por rango de dias de negocio
-- ═══════════════════════════════════════════════════════════════
DROP PROCEDURE IF EXISTS sp_personal_producto;;

CREATE PROCEDURE sp_personal_producto(
    IN pa_proceso     TINYINT,
    IN pa_id          INT,
    IN pa_id_usuario  INT,
    IN pa_id_producto INT,
    IN pa_texto       TEXT,
    IN pa_desde       DATE,
    IN pa_hasta       DATE,
    IN pa_usuario     VARCHAR(150)
)
BEGIN
    DECLARE v_ahora     DATETIME;
    DECLARE v_hoy       DATE;
    DECLARE v_lunes     DATE;
    DECLARE v_nombre    VARCHAR(255);
    DECLARE v_producto  VARCHAR(150);
    DECLARE v_id_toma   INT;
    DECLARE v_previa    VARCHAR(150);
    DECLARE v_prev_hora DATETIME;
    DECLARE v_activo    INT;
    DECLARE v_lista     TEXT;
    DECLARE done        INT DEFAULT FALSE;
    DECLARE v_id_insumo INT;
    DECLARE v_cantidad  DECIMAL(12,3);
    DECLARE v_stock_ant DECIMAL(10,3);
    DECLARE v_stock_new DECIMAL(10,3);

    -- Receta de comer aqui del producto que se toma.
    DECLARE cur_receta CURSOR FOR
        SELECT pi.id_insumo, SUM(pi.cantidad_requerida)
        FROM producto_insumo pi
        WHERE pi.id_producto = pa_id_producto
          AND pi.f_activo = 1
          AND pi.n_aplica IN ('SIEMPRE', 'AQUI')
        GROUP BY pi.id_insumo
        ORDER BY pi.id_insumo;

    -- Lo que desconto una toma, para devolverlo.
    DECLARE cur_toma CURSOR FOR
        SELECT id_insumo, p_descontado
        FROM personal_producto_gratis_insumo
        WHERE id_toma = pa_id AND p_descontado > 0
        ORDER BY id_insumo;

    DECLARE CONTINUE HANDLER FOR NOT FOUND SET done = TRUE;

    -- Dos tomas a la vez de la misma persona: la segunda choca
    -- con el UNIQUE de la semana.
    DECLARE EXIT HANDLER FOR 1062
    BEGIN
        ROLLBACK;
        SELECT 0 AS resultado, 'Ya se tomó el producto de esta semana.' AS mensaje;
    END;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        SELECT -1 AS resultado, 'Error interno en producto de personal' AS mensaje;
    END;

    SET v_ahora = CONVERT_TZ(NOW(), 'UTC', 'America/Mexico_City');
    SET v_hoy   = DATE(v_ahora - INTERVAL 1 HOUR);
    SET v_lunes = v_hoy - INTERVAL WEEKDAY(v_hoy) DAY;

    -- ── 1 · Catalogo del admin ─────────────────────────────────
    IF pa_proceso = 1 THEN

        SELECT p.id_producto, p.n_nombre_producto AS n_producto,
               c.n_nombre_categoria                 AS n_categoria,
               p.p_precio_base,
               IF(x.id_producto IS NULL, 1, 0)      AS f_permitido
        FROM producto p
        JOIN categoria c ON c.id_categoria = p.id_categoria
        LEFT JOIN personal_producto_excluido x ON x.id_producto = p.id_producto
        WHERE p.f_producto_activo = 1
        ORDER BY c.n_nombre_categoria, p.n_nombre_producto;

    -- ── 2 · Guardar NO permitidos ──────────────────────────────
    ELSEIF pa_proceso = 2 THEN

        SET v_lista = REPLACE(COALESCE(pa_texto, ''), ' ', '');

        IF v_lista <> '' AND v_lista NOT REGEXP '^[0-9]+(,[0-9]+)*$' THEN
            SELECT 0 AS resultado, 'La lista de productos no es válida.' AS mensaje;
        ELSE
            START TRANSACTION;
            DELETE FROM personal_producto_excluido;
            INSERT INTO personal_producto_excluido (id_producto)
            SELECT p.id_producto FROM producto p
            WHERE FIND_IN_SET(p.id_producto, v_lista) > 0;
            COMMIT;
            SELECT 1 AS resultado,
                   CONCAT('Guardado. ',
                          (SELECT COUNT(*) FROM personal_producto_excluido),
                          ' producto(s) no se pueden tomar gratis.') AS mensaje;
        END IF;

    -- ── 3 · Permitidos para el empleado ────────────────────────
    ELSEIF pa_proceso = 3 THEN

        SELECT p.id_producto, p.n_nombre_producto AS n_producto,
               c.n_nombre_categoria                 AS n_categoria
        FROM producto p
        JOIN categoria c ON c.id_categoria = p.id_categoria
        WHERE p.f_producto_activo = 1
          AND NOT EXISTS (SELECT 1 FROM personal_producto_excluido x
                          WHERE x.id_producto = p.id_producto)
        ORDER BY c.n_nombre_categoria, p.n_nombre_producto;

    -- ── 4 · Producto de la semana de una persona ───────────────
    ELSEIF pa_proceso = 4 THEN

        SELECT g.id_toma, g.n_producto,
               DATE_FORMAT(g.d_dia_negocio, '%Y-%m-%d')   AS d_dia,
               DATE_FORMAT(g.t_hora, '%H:%i')             AS h_hora,
               g.n_usuario_registra,
               DATE_FORMAT(v_lunes, '%Y-%m-%d')           AS d_semana
        FROM personal_producto_gratis g
        WHERE g.id_usuario = pa_id_usuario
          AND g.d_semana = v_lunes
          AND g.f_activo = 1;

    -- ── 5 · Tomar ──────────────────────────────────────────────
    ELSEIF pa_proceso = 5 THEN

        START TRANSACTION;

        -- Serializa por persona: dos toques no pasan juntos.
        SELECT username INTO v_nombre
        FROM sys_user WHERE id = pa_id_usuario AND id_rol = 7 FOR UPDATE;

        SELECT n_producto, t_hora INTO v_previa, v_prev_hora
        FROM personal_producto_gratis
        WHERE id_usuario = pa_id_usuario AND d_semana = v_lunes AND f_activo = 1
        LIMIT 1;

        SELECT p.n_nombre_producto INTO v_producto
        FROM producto p
        WHERE p.id_producto = pa_id_producto
          AND p.f_producto_activo = 1
          AND NOT EXISTS (SELECT 1 FROM personal_producto_excluido x
                          WHERE x.id_producto = p.id_producto);

        IF v_nombre IS NULL THEN
            ROLLBACK;
            SELECT 0 AS resultado, 'Esa persona no tiene el rol Empleado.' AS mensaje;
        ELSEIF v_previa IS NOT NULL THEN
            ROLLBACK;
            SELECT 0 AS resultado,
                   CONCAT('Ya se tomó el producto de esta semana: ', v_previa, ', el ',
                          ELT(WEEKDAY(v_prev_hora) + 1, 'lunes','martes','miércoles',
                              'jueves','viernes','sábado','domingo'),
                          ' a las ', DATE_FORMAT(v_prev_hora, '%H:%i'), '.') AS mensaje;
        ELSEIF v_producto IS NULL THEN
            ROLLBACK;
            SELECT 0 AS resultado, 'Ese producto no se puede tomar gratis.' AS mensaje;
        ELSE
            INSERT INTO personal_producto_gratis (id_usuario, n_empleado, d_semana, d_dia_negocio,
                                                  id_producto, n_producto, t_hora,
                                                  n_usuario_registra)
            VALUES (pa_id_usuario, v_nombre, v_lunes, v_hoy,
                    pa_id_producto, v_producto, v_ahora, pa_usuario);
            SET v_id_toma = LAST_INSERT_ID();

            -- Los SELECT ... INTO de arriba pudieron activar NOT FOUND.
            SET done = FALSE;
            OPEN cur_receta;
            receta_loop: LOOP
                FETCH cur_receta INTO v_id_insumo, v_cantidad;
                IF done THEN LEAVE receta_loop; END IF;

                SELECT stock_actual INTO v_stock_ant
                FROM insumo WHERE id_insumo = v_id_insumo FOR UPDATE;

                -- Igual que la venta: no baja de 0.
                SET v_stock_new = GREATEST(v_stock_ant - v_cantidad, 0);
                UPDATE insumo SET stock_actual = v_stock_new WHERE id_insumo = v_id_insumo;

                INSERT INTO log_inventario (
                    id_insumo, id_orden, tipo_movimiento,
                    cantidad_anterior, cantidad_nueva, diferencia,
                    n_descripcion, n_usuario
                ) VALUES (
                    v_id_insumo, NULL, 'SALIDA',
                    v_stock_ant, v_stock_new, v_stock_new - v_stock_ant,
                    LEFT(CONCAT('Producto de personal: ', v_nombre, ' (', v_producto, ')'), 300),
                    COALESCE(pa_usuario, 'sistema')
                );

                INSERT INTO personal_producto_gratis_insumo (id_toma, id_insumo, p_descontado)
                VALUES (v_id_toma, v_id_insumo, v_stock_ant - v_stock_new);
            END LOOP;
            CLOSE cur_receta;

            COMMIT;

            SELECT 1 AS resultado,
                   CONCAT('Listo: ', v_producto, '. Ya quedó tu producto de la semana.') AS mensaje,
                   v_id_toma AS id_toma,
                   DATE_FORMAT(v_ahora, '%H:%i') AS h_hora;
        END IF;

    -- ── 6 · Anular ─────────────────────────────────────────────
    ELSEIF pa_proceso = 6 THEN

        START TRANSACTION;

        SELECT f_activo, n_empleado, n_producto INTO v_activo, v_nombre, v_producto
        FROM personal_producto_gratis WHERE id_toma = pa_id FOR UPDATE;

        IF v_activo IS NULL THEN
            ROLLBACK;
            SELECT 0 AS resultado, 'No se encontró ese registro.' AS mensaje;
        ELSEIF v_activo = 0 THEN
            ROLLBACK;
            SELECT 0 AS resultado, 'Ese registro ya estaba anulado.' AS mensaje;
        ELSE
            SET done = FALSE;
            OPEN cur_toma;
            toma_loop: LOOP
                FETCH cur_toma INTO v_id_insumo, v_cantidad;
                IF done THEN LEAVE toma_loop; END IF;

                SELECT stock_actual INTO v_stock_ant
                FROM insumo WHERE id_insumo = v_id_insumo FOR UPDATE;

                SET v_stock_new = v_stock_ant + v_cantidad;
                UPDATE insumo SET stock_actual = v_stock_new WHERE id_insumo = v_id_insumo;

                INSERT INTO log_inventario (
                    id_insumo, id_orden, tipo_movimiento,
                    cantidad_anterior, cantidad_nueva, diferencia,
                    n_descripcion, n_usuario
                ) VALUES (
                    v_id_insumo, NULL, 'DEVOLUCION',
                    v_stock_ant, v_stock_new, v_stock_new - v_stock_ant,
                    LEFT(CONCAT('Anulado producto de personal: ', v_nombre, ' (', v_producto, ')'), 300),
                    COALESCE(pa_usuario, 'sistema')
                );
            END LOOP;
            CLOSE cur_toma;

            UPDATE personal_producto_gratis
            SET f_activo = 0, t_anulado = v_ahora, n_usuario_anula = pa_usuario
            WHERE id_toma = pa_id;

            COMMIT;
            SELECT 1 AS resultado,
                   CONCAT('Anulado. ', v_nombre, ' puede tomar otro producto esta semana.') AS mensaje;
        END IF;

    -- ── 7 · Bitacora ───────────────────────────────────────────
    ELSEIF pa_proceso = 7 THEN

        SELECT g.id_toma, g.id_usuario, g.n_empleado, g.n_producto,
               DATE_FORMAT(g.d_semana, '%Y-%m-%d')        AS d_semana,
               DATE_FORMAT(g.d_dia_negocio, '%Y-%m-%d')   AS d_dia,
               DATE_FORMAT(g.t_hora, '%H:%i')             AS h_hora,
               g.n_usuario_registra, g.f_activo, g.n_usuario_anula,
               DATE_FORMAT(g.t_anulado, '%Y-%m-%d %H:%i') AS t_anulado
        FROM personal_producto_gratis g
        WHERE g.d_dia_negocio BETWEEN COALESCE(pa_desde, v_lunes) AND COALESCE(pa_hasta, v_hoy)
        ORDER BY g.t_hora DESC, g.id_toma DESC;

    END IF;
END ;;

DELIMITER ;
