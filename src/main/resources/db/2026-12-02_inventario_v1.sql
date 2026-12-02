-- ═══════════════════════════════════════════════════════════════
-- Inventario v1 — El Rincon en las Arboledas
-- Fecha: 2026-12-02
--
-- Por que: el cliente ya cargo sus insumos y va a cargar recetas.
-- Con recetas, cada venta escribe en log_inventario con su id_orden,
-- y eso rompia el cierre del dia:
--   · fk_log_orden (log_inventario -> orden) no tiene ON DELETE, y
--     sp_cierre_dia borra las ordenes que archiva. El DELETE fallaba,
--     el cierre se revertia completo y devolvia -1, todos los dias.
--
-- Que cambia (NO borra ni modifica datos existentes):
--   1. Respaldo de las tablas de inventario (bak_*_20261202).
--   2. Se quita fk_log_orden. El indice se queda. El kardex conserva
--      el numero de orden, que se sigue cruzando con hist_orden.id_orden
--      despues del cierre. sp_cierre_dia no se toca.
--   3. log_inventario.id_insumo acepta NULL, solo para registros
--      ERROR. Antes el handler insertaba id_insumo = 0, la FK lo
--      rechazaba y el error no quedaba en ningun lado.
--   4. sp_descontar_inventario_orden nuevo:
--      · Tambien descuenta los EXTRAS (opcion_insumo x cantidad del
--        extra, igual que se cobran en sp_agregar_item_con_extras).
--      · Concilia: descuenta lo que la orden pide MENOS lo que esa
--        orden ya desconto. Reabrir y volver a cobrar ya no descuenta
--        dos veces; si se quito un producto, devuelve la diferencia
--        (DEVOLUCION).
--      · Bloquea la orden (FOR UPDATE): dos cobros simultaneos de la
--        misma orden no descuentan dos veces.
--      · El handler guarda el mensaje real del error.
--   5. sp_gestion_inventario:
--      · proceso 10 (movimientos) con LEFT JOIN, para ver los ERROR.
--      · proceso 11 (salida manual) ya no deja el stock en negativo.
--      Lo demas es identico a la version anterior.
--
-- Repetible: se puede correr dos veces sin error.
--
-- ANTES DE CORRER EN PRODUCCION: comparar sp_gestion_inventario y
-- sp_descontar_inventario_orden con la definicion viva
-- (SHOW CREATE PROCEDURE). Esta version parte del dump del
-- 2026-09-11; si produccion cambio, ajustar aqui primero.
--
-- Ejecutar con el cliente de mysql, NO en la consola web de Railway:
-- lleva DELIMITER y la consola no lo entiende.
--   railway run --service MySQL -- sh -c 'mysql -h $RAILWAY_TCP_PROXY_DOMAIN \
--     -P $RAILWAY_TCP_PROXY_PORT -u $MYSQLUSER -p$MYSQLPASSWORD \
--     $MYSQLDATABASE < src/main/resources/db/2026-12-02_inventario_v1.sql'
--
-- Reversa: db/rollback/2026-12-02_revertir_inventario.sql
-- ═══════════════════════════════════════════════════════════════

-- ── 1. Respaldos (si ya existen, no se pisan) ───────────────────
CREATE TABLE IF NOT EXISTS bak_insumo_20261202          AS SELECT * FROM insumo;
CREATE TABLE IF NOT EXISTS bak_log_inventario_20261202  AS SELECT * FROM log_inventario;
CREATE TABLE IF NOT EXISTS bak_producto_insumo_20261202 AS SELECT * FROM producto_insumo;
CREATE TABLE IF NOT EXISTS bak_opcion_insumo_20261202   AS SELECT * FROM opcion_insumo;

-- ── 2. Quitar fk_log_orden (solo si existe) ─────────────────────
SET @hay_fk := (
    SELECT COUNT(*) FROM information_schema.table_constraints
    WHERE constraint_schema = DATABASE()
      AND table_name        = 'log_inventario'
      AND constraint_name   = 'fk_log_orden'
      AND constraint_type   = 'FOREIGN KEY'
);
SET @sql := IF(@hay_fk > 0,
    'ALTER TABLE log_inventario DROP FOREIGN KEY fk_log_orden',
    'SELECT ''fk_log_orden ya no existe'' AS aviso');
PREPARE st FROM @sql; EXECUTE st; DEALLOCATE PREPARE st;

-- ── 3. id_insumo opcional (solo para registros ERROR) ───────────
ALTER TABLE log_inventario
    MODIFY COLUMN id_insumo INT NULL
    COMMENT 'NULL solo en registros ERROR, que no corresponden a un insumo';

-- ── 4. sp_descontar_inventario_orden ────────────────────────────
DROP PROCEDURE IF EXISTS sp_descontar_inventario_orden;

DELIMITER ;;

CREATE PROCEDURE sp_descontar_inventario_orden(
    IN p_id_orden INT,
    IN p_usuario  VARCHAR(150)
)
BEGIN
    DECLARE done        INT DEFAULT FALSE;
    DECLARE v_id_insumo INT;
    DECLARE v_delta     DECIMAL(12,3);
    DECLARE v_stock_ant DECIMAL(10,3);
    DECLARE v_stock_new DECIMAL(10,3);
    DECLARE v_msg_error TEXT;
    DECLARE v_bloqueo   INT;

    -- delta > 0: falta descontar. delta < 0: se desconto de mas
    -- (se quito algo de la orden al reabrirla) y se devuelve.
    DECLARE cur_delta CURSOR FOR
        SELECT id_insumo, requerido - descontado
        FROM tmp_inv_conciliacion
        WHERE requerido <> descontado
        ORDER BY id_insumo;            -- mismo orden de candados siempre

    DECLARE CONTINUE HANDLER FOR NOT FOUND SET done = TRUE;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        -- GET DIAGNOSTICS va antes del ROLLBACK, que limpia el motivo.
        GET DIAGNOSTICS CONDITION 1 v_msg_error = MESSAGE_TEXT;
        ROLLBACK;
        DROP TEMPORARY TABLE IF EXISTS tmp_inv_conciliacion;
        -- No se relanza: el cobro de la orden no debe tronar por el
        -- inventario. Queda registrado y se ve en Movimientos.
        INSERT INTO log_inventario (
            id_insumo, id_orden, tipo_movimiento,
            cantidad_anterior, cantidad_nueva, diferencia,
            n_descripcion, n_usuario
        ) VALUES (
            NULL, p_id_orden, 'ERROR', 0, 0, 0,
            LEFT(CONCAT('Error al descontar inventario de la orden #', p_id_orden, ': ',
                        COALESCE(v_msg_error, 'sin detalle')), 300),
            COALESCE(p_usuario, 'sistema')
        );
    END;

    START TRANSACTION;

    -- Serializa cobros de la misma orden (doble clic, dos cajas).
    SELECT id_orden INTO v_bloqueo FROM orden WHERE id_orden = p_id_orden FOR UPDATE;

    DROP TEMPORARY TABLE IF EXISTS tmp_inv_conciliacion;
    CREATE TEMPORARY TABLE tmp_inv_conciliacion (
        id_insumo  INT PRIMARY KEY,
        requerido  DECIMAL(12,3) NOT NULL DEFAULT 0,
        descontado DECIMAL(12,3) NOT NULL DEFAULT 0
    );

    -- Lo que la orden pide hoy: productos...
    INSERT INTO tmp_inv_conciliacion (id_insumo, requerido)
    SELECT pi.id_insumo, SUM(pi.cantidad_requerida * oi.p_cantidad)
    FROM orden_item oi
    JOIN producto_insumo pi
      ON pi.id_producto = oi.id_producto AND pi.f_activo = 1
    WHERE oi.id_orden = p_id_orden
    GROUP BY pi.id_insumo;

    -- ...mas extras (la cantidad del extra ya es por renglon, igual
    -- que su precio en sp_agregar_item_con_extras).
    INSERT INTO tmp_inv_conciliacion (id_insumo, requerido)
    SELECT x.id_insumo, x.total FROM (
        SELECT opi.id_insumo, SUM(opi.cantidad_requerida * oio.p_cantidad) AS total
        FROM orden_item oi
        JOIN orden_item_opcion oio ON oio.id_orden_item = oi.id_orden_item
        JOIN opcion_insumo opi
          ON opi.id_subcategoria_opcion = oio.id_subcategoria_opcion AND opi.f_activo = 1
        WHERE oi.id_orden = p_id_orden
        GROUP BY opi.id_insumo
    ) x
    ON DUPLICATE KEY UPDATE requerido = requerido + x.total;

    -- Lo que esta orden ya desconto (SALIDA resta, DEVOLUCION suma;
    -- diferencia ya trae el signo). Es lo que realmente salio del
    -- stock, aunque haya topado en 0.
    INSERT INTO tmp_inv_conciliacion (id_insumo, descontado)
    SELECT y.id_insumo, y.neto FROM (
        SELECT l.id_insumo, -SUM(l.diferencia) AS neto
        FROM log_inventario l
        WHERE l.id_orden = p_id_orden
          AND l.id_insumo IS NOT NULL
          AND l.tipo_movimiento IN ('SALIDA', 'DEVOLUCION')
        GROUP BY l.id_insumo
    ) y
    ON DUPLICATE KEY UPDATE descontado = y.neto;

    -- El SELECT ... INTO del candado pudo activar el handler NOT FOUND.
    SET done = FALSE;
    OPEN cur_delta;
    read_loop: LOOP
        FETCH cur_delta INTO v_id_insumo, v_delta;
        IF done THEN LEAVE read_loop; END IF;

        SELECT stock_actual INTO v_stock_ant
        FROM insumo WHERE id_insumo = v_id_insumo FOR UPDATE;

        IF v_delta > 0 THEN
            -- No baja de 0: la venta nunca se bloquea por inventario.
            SET v_stock_new = GREATEST(v_stock_ant - v_delta, 0);
            UPDATE insumo SET stock_actual = v_stock_new WHERE id_insumo = v_id_insumo;
            INSERT INTO log_inventario (
                id_insumo, id_orden, tipo_movimiento,
                cantidad_anterior, cantidad_nueva, diferencia,
                n_descripcion, n_usuario
            ) VALUES (
                v_id_insumo, p_id_orden, 'SALIDA',
                v_stock_ant, v_stock_new, v_stock_new - v_stock_ant,
                CONCAT('Cierre orden #', p_id_orden), COALESCE(p_usuario, 'sistema')
            );
        ELSE
            SET v_stock_new = v_stock_ant - v_delta;   -- v_delta < 0: suma
            UPDATE insumo SET stock_actual = v_stock_new WHERE id_insumo = v_id_insumo;
            INSERT INTO log_inventario (
                id_insumo, id_orden, tipo_movimiento,
                cantidad_anterior, cantidad_nueva, diferencia,
                n_descripcion, n_usuario
            ) VALUES (
                v_id_insumo, p_id_orden, 'DEVOLUCION',
                v_stock_ant, v_stock_new, v_stock_new - v_stock_ant,
                CONCAT('Ajuste al volver a cobrar la orden #', p_id_orden), COALESCE(p_usuario, 'sistema')
            );
        END IF;
    END LOOP;
    CLOSE cur_delta;

    DROP TEMPORARY TABLE IF EXISTS tmp_inv_conciliacion;
    COMMIT;
END ;;

DELIMITER ;

-- ── 5. sp_gestion_inventario (procesos 10 y 11) ─────────────────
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

    -- 1. LISTAR INSUMOS ACTIVOS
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

    -- 2. ALTA DE INSUMO
    ELSEIF p_tipo_proceso = 2 THEN
        START TRANSACTION;
        INSERT INTO insumo (n_nombre, id_categoria_insumo, id_unidad_medida, stock_actual, stock_minimo)
        VALUES (p_nombre, p_id_categoria, p_id_unidad, COALESCE(p_stock_inicial, 0), COALESCE(p_stock_minimo, 0));
        SET v_stock_nuevo = COALESCE(p_stock_inicial, 0);
        INSERT INTO log_inventario (id_insumo, tipo_movimiento, cantidad_anterior, cantidad_nueva, diferencia, n_descripcion, n_usuario)
        VALUES (LAST_INSERT_ID(), 'ALTA', 0, v_stock_nuevo, v_stock_nuevo, CONCAT('Alta de insumo: ', p_nombre), p_usuario);
        COMMIT;
        SELECT 1 AS resultado, 'Insumo creado correctamente' AS mensaje;

    -- 3. EDITAR INSUMO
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

    -- 4. DESACTIVAR INSUMO (con validacion de recetas)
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

    -- 5. ENTRADA DE STOCK
    ELSEIF p_tipo_proceso = 5 THEN
        START TRANSACTION;
        SELECT stock_actual INTO v_stock_anterior FROM insumo WHERE id_insumo = p_id_insumo FOR UPDATE;
        SET v_stock_nuevo = v_stock_anterior + p_cantidad_entrada;
        UPDATE insumo SET stock_actual = v_stock_nuevo WHERE id_insumo = p_id_insumo;
        INSERT INTO log_inventario (id_insumo, tipo_movimiento, cantidad_anterior, cantidad_nueva, diferencia, n_descripcion, n_usuario)
        VALUES (p_id_insumo, 'ENTRADA', v_stock_anterior, v_stock_nuevo, p_cantidad_entrada, COALESCE(p_descripcion, 'Entrada de stock'), p_usuario);
        COMMIT;
        SELECT 1 AS resultado, CONCAT('Stock actualizado. Nuevo stock: ', v_stock_nuevo) AS mensaje;

    -- 6. LISTAR CATEGORIAS
    ELSEIF p_tipo_proceso = 6 THEN
        SELECT id_categoria_insumo AS id, n_nombre AS nombre, n_descripcion, f_activo
        FROM categoria_insumo WHERE f_activo = 1 ORDER BY n_nombre;

    -- 7. LISTAR UNIDADES DE MEDIDA
    ELSEIF p_tipo_proceso = 7 THEN
        SELECT id_unidad_medida AS id, n_nombre AS nombre, n_abreviacion, f_activo
        FROM unidad_medida WHERE f_activo = 1 ORDER BY n_nombre;

    -- 8. ALTA CATEGORIA
    ELSEIF p_tipo_proceso = 8 THEN
        INSERT INTO categoria_insumo (n_nombre, n_descripcion) VALUES (p_nombre, p_descripcion);
        SELECT 1 AS resultado, 'Categoria creada' AS mensaje;

    -- 9. ALTA UNIDAD DE MEDIDA
    ELSEIF p_tipo_proceso = 9 THEN
        INSERT INTO unidad_medida (n_nombre, n_abreviacion) VALUES (p_nombre, p_descripcion);
        SELECT 1 AS resultado, 'Unidad de medida creada' AS mensaje;

    -- 10. LOG DE MOVIMIENTOS
    --     LEFT JOIN: los registros ERROR no tienen insumo y antes no se veian.
    ELSEIF p_tipo_proceso = 10 THEN
        SELECT l.id_log, i.n_nombre AS insumo, l.tipo_movimiento, l.cantidad_anterior,
            l.cantidad_nueva, l.diferencia, um.n_abreviacion AS unidad,
            l.n_descripcion, l.n_usuario, l.id_orden, l.t_fecha
        FROM log_inventario l
        LEFT JOIN insumo i         ON i.id_insumo        = l.id_insumo
        LEFT JOIN unidad_medida um ON um.id_unidad_medida = i.id_unidad_medida
        ORDER BY l.t_fecha DESC, l.id_log DESC
        LIMIT 200;

    -- 11. SALIDA MANUAL DE STOCK (merma, ajuste)
    --     Ya no deja el stock en negativo.
    ELSEIF p_tipo_proceso = 11 THEN
        IF p_cantidad_entrada IS NULL OR p_cantidad_entrada <= 0 THEN
            SELECT -2 AS resultado, 'La cantidad debe ser mayor a 0' AS mensaje;
        ELSE
            START TRANSACTION;
            SELECT stock_actual INTO v_stock_anterior FROM insumo WHERE id_insumo = p_id_insumo FOR UPDATE;
            IF p_cantidad_entrada > v_stock_anterior THEN
                ROLLBACK;
                SELECT -2 AS resultado,
                    CONCAT('La salida (', p_cantidad_entrada, ') supera el stock actual (', v_stock_anterior, ')') AS mensaje;
            ELSE
                SET v_stock_nuevo = v_stock_anterior - p_cantidad_entrada;
                UPDATE insumo SET stock_actual = v_stock_nuevo WHERE id_insumo = p_id_insumo;
                INSERT INTO log_inventario (id_insumo, tipo_movimiento, cantidad_anterior, cantidad_nueva, diferencia, n_descripcion, n_usuario)
                VALUES (p_id_insumo, 'SALIDA', v_stock_anterior, v_stock_nuevo, -p_cantidad_entrada,
                        COALESCE(NULLIF(p_descripcion, ''), 'Salida manual'), p_usuario);
                COMMIT;
                SELECT 1 AS resultado, CONCAT('Salida registrada. Nuevo stock: ', v_stock_nuevo) AS mensaje;
            END IF;
        END IF;

    -- 12. REACTIVAR INSUMO
    ELSEIF p_tipo_proceso = 12 THEN
        UPDATE insumo SET f_activo = 1 WHERE id_insumo = p_id_insumo;
        INSERT INTO log_inventario (id_insumo, tipo_movimiento, cantidad_anterior, cantidad_nueva, diferencia, n_descripcion, n_usuario)
        SELECT p_id_insumo, 'ALTA', stock_actual, stock_actual, 0, 'Insumo reactivado', p_usuario
        FROM insumo WHERE id_insumo = p_id_insumo;
        SELECT 1 AS resultado, 'Insumo reactivado correctamente' AS mensaje;

    -- 13. ELIMINAR INSUMO DEFINITIVAMENTE
    --     Se conserva por compatibilidad, pero el controlador ya no lo
    --     deja llamar: borra el historial del insumo.
    ELSEIF p_tipo_proceso = 13 THEN
        IF EXISTS (SELECT 1 FROM insumo WHERE id_insumo = p_id_insumo AND f_activo = 1) THEN
            SELECT -2 AS resultado, 'Solo puedes eliminar insumos desactivados.' AS mensaje;
        ELSE
            DELETE FROM log_inventario WHERE id_insumo = p_id_insumo;
            DELETE FROM insumo WHERE id_insumo = p_id_insumo;
            SELECT 1 AS resultado, 'Insumo eliminado definitivamente' AS mensaje;
        END IF;

    -- 14. LISTAR INSUMOS DESACTIVADOS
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
