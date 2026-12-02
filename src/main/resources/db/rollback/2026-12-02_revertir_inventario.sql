-- ═══════════════════════════════════════════════════════════════
-- Revertir inventario v1 (2026-12-02)
--
-- Regresa sp_descontar_inventario_orden y sp_gestion_inventario a la
-- version anterior. NO borra datos ni los respaldos bak_*_20261202.
--
-- Lo que NO se revierte, a proposito:
--   · fk_log_orden NO se vuelve a crear. Con ella, el cierre del dia
--     falla en cuanto hay ventas con receta (ver el script original).
--     Ademas no se podria crear si ya hubo cierres: el log apunta a
--     ordenes que el cierre ya archivo y borro.
--   · log_inventario.id_insumo se queda aceptando NULL si ya hay
--     registros ERROR; si no hay ninguno, se regresa a NOT NULL.
--
-- Mismo modo de ejecucion que el script original (cliente mysql).
-- ═══════════════════════════════════════════════════════════════

-- ── id_insumo NOT NULL solo si no hay registros que lo impidan ──
SET @hay_nulos := (SELECT COUNT(*) FROM log_inventario WHERE id_insumo IS NULL);
SET @sql := IF(@hay_nulos = 0,
    'ALTER TABLE log_inventario MODIFY COLUMN id_insumo INT NOT NULL',
    'SELECT ''Hay registros ERROR con id_insumo NULL: la columna se queda NULL'' AS aviso');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- ── sp_descontar_inventario_orden (version del 2026-09-11) ──────
DROP PROCEDURE IF EXISTS sp_descontar_inventario_orden;

DELIMITER ;;

CREATE PROCEDURE sp_descontar_inventario_orden(
    IN p_id_orden INT,
    IN p_usuario  VARCHAR(150)
)
BEGIN
    DECLARE done         INT DEFAULT FALSE;
    DECLARE v_id_insumo  INT;
    DECLARE v_cantidad   DECIMAL(10,3);
    DECLARE v_stock_ant  DECIMAL(10,3);
    DECLARE v_stock_new  DECIMAL(10,3);

    DECLARE cur_insumos CURSOR FOR
        SELECT
            pi.id_insumo,
            SUM(pi.cantidad_requerida * oi.p_cantidad) AS total_a_descontar
        FROM orden_item oi
        JOIN producto_insumo pi
            ON pi.id_producto = oi.id_producto AND pi.f_activo = 1
        WHERE oi.id_orden = p_id_orden
        GROUP BY pi.id_insumo;

    DECLARE CONTINUE HANDLER FOR NOT FOUND SET done = TRUE;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        INSERT INTO log_inventario (
            id_insumo, id_orden, tipo_movimiento,
            cantidad_anterior, cantidad_nueva, diferencia,
            n_descripcion, n_usuario
        ) VALUES (
            0, p_id_orden, 'ERROR',
            0, 0, 0,
            'Error al descontar inventario de orden', p_usuario
        );
    END;

    START TRANSACTION;

    OPEN cur_insumos;

    read_loop: LOOP
        FETCH cur_insumos INTO v_id_insumo, v_cantidad;
        IF done THEN LEAVE read_loop; END IF;

        SELECT stock_actual INTO v_stock_ant
        FROM insumo WHERE id_insumo = v_id_insumo FOR UPDATE;

        SET v_stock_new = GREATEST(v_stock_ant - v_cantidad, 0);

        UPDATE insumo
        SET stock_actual = v_stock_new
        WHERE id_insumo = v_id_insumo;

        INSERT INTO log_inventario (
            id_insumo, id_orden, tipo_movimiento,
            cantidad_anterior, cantidad_nueva, diferencia,
            n_descripcion, n_usuario
        ) VALUES (
            v_id_insumo, p_id_orden, 'SALIDA',
            v_stock_ant, v_stock_new, -(v_stock_ant - v_stock_new),
            CONCAT('Cierre orden #', p_id_orden), p_usuario
        );

    END LOOP;

    CLOSE cur_insumos;
    COMMIT;

END ;;

DELIMITER ;

-- ── sp_gestion_inventario (version del 2026-09-11) ──────────────
-- Solo difiere en los procesos 10 (JOIN) y 11 (sin tope).
DROP PROCEDURE IF EXISTS sp_gestion_inventario;

DELIMITER ;;

CREATE PROCEDURE sp_gestion_inventario(
    IN p_tipo_proceso     TINYINT,
    IN p_id_insumo        INT,
    IN p_nombre           VARCHAR(150),
    IN p_id_categoria     INT,
    IN p_id_unidad        INT,
    IN p_stock_inicial    DECIMAL(10,3),
    IN p_stock_minimo     DECIMAL(10,3),
    IN p_cantidad_entrada DECIMAL(10,3),
    IN p_descripcion      VARCHAR(300),
    IN p_usuario          VARCHAR(150)
)
BEGIN
    DECLARE v_stock_anterior DECIMAL(10,3) DEFAULT 0;
    DECLARE v_stock_nuevo    DECIMAL(10,3) DEFAULT 0;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        ROLLBACK;
        SELECT -1 AS resultado, 'Error interno en sp_gestion_inventario' AS mensaje;
    END;

    IF p_tipo_proceso = 1 THEN
        SELECT i.id_insumo, i.n_nombre, ci.n_nombre AS categoria, um.n_nombre AS unidad_medida,
            um.n_abreviacion AS abreviacion, i.stock_actual, i.stock_minimo,
            i.id_categoria_insumo, i.id_unidad_medida,
            CASE WHEN i.stock_actual <= i.stock_minimo AND i.stock_minimo > 0 THEN 1 ELSE 0 END AS alerta_stock_bajo,
            i.f_activo, i.t_fecha_alta
        FROM insumo i
        JOIN categoria_insumo ci ON ci.id_categoria_insumo = i.id_categoria_insumo
        JOIN unidad_medida um    ON um.id_unidad_medida    = i.id_unidad_medida
        WHERE i.f_activo = 1
        ORDER BY ci.n_nombre, i.n_nombre;

    ELSEIF p_tipo_proceso = 2 THEN
        START TRANSACTION;
        INSERT INTO insumo (n_nombre, id_categoria_insumo, id_unidad_medida, stock_actual, stock_minimo)
        VALUES (p_nombre, p_id_categoria, p_id_unidad, COALESCE(p_stock_inicial, 0), COALESCE(p_stock_minimo, 0));
        SET v_stock_nuevo = COALESCE(p_stock_inicial, 0);
        INSERT INTO log_inventario (id_insumo, tipo_movimiento, cantidad_anterior, cantidad_nueva, diferencia, n_descripcion, n_usuario)
        VALUES (LAST_INSERT_ID(), 'ALTA', 0, v_stock_nuevo, v_stock_nuevo, CONCAT('Alta de insumo: ', p_nombre), p_usuario);
        COMMIT;
        SELECT 1 AS resultado, 'Insumo creado correctamente' AS mensaje;

    ELSEIF p_tipo_proceso = 3 THEN
        UPDATE insumo
        SET n_nombre            = COALESCE(p_nombre,       n_nombre),
            id_categoria_insumo = COALESCE(p_id_categoria, id_categoria_insumo),
            id_unidad_medida    = COALESCE(p_id_unidad,    id_unidad_medida),
            stock_minimo        = COALESCE(p_stock_minimo, stock_minimo)
        WHERE id_insumo = p_id_insumo;
        INSERT INTO log_inventario (id_insumo, tipo_movimiento, cantidad_anterior, cantidad_nueva, diferencia, n_descripcion, n_usuario)
        SELECT p_id_insumo, 'EDICION', stock_actual, stock_actual, 0, 'Edicion de datos del insumo', p_usuario
        FROM insumo WHERE id_insumo = p_id_insumo;
        SELECT 1 AS resultado, 'Insumo actualizado correctamente' AS mensaje;

    ELSEIF p_tipo_proceso = 4 THEN
        IF EXISTS (SELECT 1 FROM producto_insumo WHERE id_insumo = p_id_insumo AND f_activo = 1) THEN
            SELECT -2 AS resultado,
                CONCAT('No se puede desactivar. Este insumo esta en ',
                    (SELECT COUNT(*) FROM producto_insumo WHERE id_insumo = p_id_insumo AND f_activo = 1),
                    ' receta(s) de producto activa(s). Quitalo primero de las recetas.') AS mensaje;
        ELSEIF EXISTS (SELECT 1 FROM opcion_insumo WHERE id_insumo = p_id_insumo AND f_activo = 1) THEN
            SELECT -2 AS resultado,
                CONCAT('No se puede desactivar. Este insumo esta en ',
                    (SELECT COUNT(*) FROM opcion_insumo WHERE id_insumo = p_id_insumo AND f_activo = 1),
                    ' receta(s) de extra activa(s). Quitalo primero de las recetas.') AS mensaje;
        ELSE
            UPDATE insumo SET f_activo = 0 WHERE id_insumo = p_id_insumo;
            INSERT INTO log_inventario (id_insumo, tipo_movimiento, cantidad_anterior, cantidad_nueva, diferencia, n_descripcion, n_usuario)
            SELECT p_id_insumo, 'BAJA', stock_actual, stock_actual, 0, 'Insumo desactivado', p_usuario
            FROM insumo WHERE id_insumo = p_id_insumo;
            SELECT 1 AS resultado, 'Insumo desactivado correctamente' AS mensaje;
        END IF;

    ELSEIF p_tipo_proceso = 5 THEN
        START TRANSACTION;
        SELECT stock_actual INTO v_stock_anterior FROM insumo WHERE id_insumo = p_id_insumo FOR UPDATE;
        SET v_stock_nuevo = v_stock_anterior + p_cantidad_entrada;
        UPDATE insumo SET stock_actual = v_stock_nuevo WHERE id_insumo = p_id_insumo;
        INSERT INTO log_inventario (id_insumo, tipo_movimiento, cantidad_anterior, cantidad_nueva, diferencia, n_descripcion, n_usuario)
        VALUES (p_id_insumo, 'ENTRADA', v_stock_anterior, v_stock_nuevo, p_cantidad_entrada, COALESCE(p_descripcion, 'Entrada de stock'), p_usuario);
        COMMIT;
        SELECT 1 AS resultado, CONCAT('Stock actualizado. Nuevo stock: ', v_stock_nuevo) AS mensaje;

    ELSEIF p_tipo_proceso = 6 THEN
        SELECT id_categoria_insumo AS id, n_nombre AS nombre, n_descripcion, f_activo
        FROM categoria_insumo WHERE f_activo = 1 ORDER BY n_nombre;

    ELSEIF p_tipo_proceso = 7 THEN
        SELECT id_unidad_medida AS id, n_nombre AS nombre, n_abreviacion, f_activo
        FROM unidad_medida WHERE f_activo = 1 ORDER BY n_nombre;

    ELSEIF p_tipo_proceso = 8 THEN
        INSERT INTO categoria_insumo (n_nombre, n_descripcion) VALUES (p_nombre, p_descripcion);
        SELECT 1 AS resultado, 'Categoria creada' AS mensaje;

    ELSEIF p_tipo_proceso = 9 THEN
        INSERT INTO unidad_medida (n_nombre, n_abreviacion) VALUES (p_nombre, p_descripcion);
        SELECT 1 AS resultado, 'Unidad de medida creada' AS mensaje;

    ELSEIF p_tipo_proceso = 10 THEN
        SELECT l.id_log, i.n_nombre AS insumo, l.tipo_movimiento, l.cantidad_anterior,
            l.cantidad_nueva, l.diferencia, um.n_abreviacion AS unidad,
            l.n_descripcion, l.n_usuario, l.id_orden, l.t_fecha
        FROM log_inventario l
        JOIN insumo i         ON i.id_insumo        = l.id_insumo
        JOIN unidad_medida um ON um.id_unidad_medida = i.id_unidad_medida
        ORDER BY l.t_fecha DESC
        LIMIT 200;

    ELSEIF p_tipo_proceso = 11 THEN
        START TRANSACTION;
        SELECT stock_actual INTO v_stock_anterior FROM insumo WHERE id_insumo = p_id_insumo FOR UPDATE;
        SET v_stock_nuevo = v_stock_anterior - p_cantidad_entrada;
        UPDATE insumo SET stock_actual = v_stock_nuevo WHERE id_insumo = p_id_insumo;
        INSERT INTO log_inventario (id_insumo, tipo_movimiento, cantidad_anterior, cantidad_nueva, diferencia, n_descripcion, n_usuario)
        VALUES (p_id_insumo, 'SALIDA', v_stock_anterior, v_stock_nuevo, -p_cantidad_entrada,
                COALESCE(p_descripcion, 'Salida manual'), p_usuario);
        COMMIT;
        SELECT 1 AS resultado, CONCAT('Salida registrada. Nuevo stock: ', v_stock_nuevo) AS mensaje;

    ELSEIF p_tipo_proceso = 12 THEN
        UPDATE insumo SET f_activo = 1 WHERE id_insumo = p_id_insumo;
        INSERT INTO log_inventario (id_insumo, tipo_movimiento, cantidad_anterior, cantidad_nueva, diferencia, n_descripcion, n_usuario)
        SELECT p_id_insumo, 'ALTA', stock_actual, stock_actual, 0, 'Insumo reactivado', p_usuario
        FROM insumo WHERE id_insumo = p_id_insumo;
        SELECT 1 AS resultado, 'Insumo reactivado correctamente' AS mensaje;

    ELSEIF p_tipo_proceso = 13 THEN
        IF EXISTS (SELECT 1 FROM insumo WHERE id_insumo = p_id_insumo AND f_activo = 1) THEN
            SELECT -2 AS resultado, 'Solo puedes eliminar insumos desactivados.' AS mensaje;
        ELSE
            DELETE FROM log_inventario WHERE id_insumo = p_id_insumo;
            DELETE FROM insumo WHERE id_insumo = p_id_insumo;
            SELECT 1 AS resultado, 'Insumo eliminado definitivamente' AS mensaje;
        END IF;

    ELSEIF p_tipo_proceso = 14 THEN
        SELECT i.id_insumo, i.n_nombre, ci.n_nombre AS categoria,
            um.n_nombre AS unidad_medida, um.n_abreviacion AS abreviacion,
            i.stock_actual, i.stock_minimo, i.t_fecha_alta
        FROM insumo i
        JOIN categoria_insumo ci ON ci.id_categoria_insumo = i.id_categoria_insumo
        JOIN unidad_medida um    ON um.id_unidad_medida    = i.id_unidad_medida
        WHERE i.f_activo = 0
        ORDER BY ci.n_nombre, i.n_nombre;

    END IF;

END ;;

DELIMITER ;
