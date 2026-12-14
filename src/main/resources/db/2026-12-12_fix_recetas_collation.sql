-- ============================================================================
-- 2026-12-12 · Recetas: «Illegal mix of collations» en produccion
--
-- Mismo problema que sp_gestion_usuarios (2026-12-04): la base de
-- produccion tiene por defecto utf8mb4_0900_ai_ci, asi que p_aplica,
-- v_aplica y v_consumo nacieron con esa collation, y producto_insumo
-- (n_aplica) es utf8mb4_unicode_ci. En local (MariaDB) no truena.
--
-- Sintomas:
--   · Recetas: agregar / editar renglon y "usar lo mismo en las otras
--     N recetas" -> "Error interno en sp_gestion_recetas". Ver si funciona.
--   · Cobro de ordenes: sp_descontar_inventario_orden cae en su handler,
--     NO descuenta inventario y deja un renglon ERROR en log_inventario
--     (el cobro no truena, por eso nadie lo nota).
--
-- Arreglo: los MISMOS procedimientos del 2026-12-03 con esas tres
-- variables declaradas en utf8mb4_unicode_ci. La logica no cambia.
-- Repetible. Ejecutar con el cliente mysql (lleva DELIMITER).
--
-- ANTES de correr, confirmar diagnostico:
--   SELECT TABLE_NAME, COLUMN_NAME, COLLATION_NAME FROM information_schema.columns
--    WHERE table_schema = DATABASE() AND table_name='producto_insumo' AND column_name='n_aplica';
--   SELECT ROUTINE_NAME, DATABASE_COLLATION FROM information_schema.routines
--    WHERE routine_schema = DATABASE()
--      AND routine_name IN ('sp_gestion_recetas','sp_descontar_inventario_orden');
--   SELECT * FROM log_inventario
--    WHERE tipo_movimiento='ERROR' ORDER BY 1 DESC LIMIT 20;
-- Si n_aplica es unicode_ci, las rutinas 0900_ai_ci y hay ERROR con
-- "Illegal mix of collations": es esto.
-- ============================================================================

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
    DECLARE v_consumo   VARCHAR(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

    -- delta > 0: falta descontar. delta < 0: se desconto de mas
    -- (se quito algo de la orden, o cambio de llevar a aqui) y se devuelve.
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
    -- Sin tipo de consumo (WhatsApp, domicilio) se trata como LLEVAR.
    SELECT id_orden,
           CASE UPPER(TRIM(COALESCE(n_tipo_consumo, ''))) WHEN 'AQUI' THEN 'AQUI' ELSE 'LLEVAR' END
      INTO v_bloqueo, v_consumo
      FROM orden WHERE id_orden = p_id_orden FOR UPDATE;

    DROP TEMPORARY TABLE IF EXISTS tmp_inv_conciliacion;
    CREATE TEMPORARY TABLE tmp_inv_conciliacion (
        id_insumo  INT PRIMARY KEY,
        requerido  DECIMAL(12,3) NOT NULL DEFAULT 0,
        descontado DECIMAL(12,3) NOT NULL DEFAULT 0
    );

    -- Lo que la orden pide hoy: productos (solo las lineas que aplican
    -- a como se va a consumir)...
    INSERT INTO tmp_inv_conciliacion (id_insumo, requerido)
    SELECT pi.id_insumo, SUM(pi.cantidad_requerida * oi.p_cantidad)
    FROM orden_item oi
    JOIN producto_insumo pi
      ON pi.id_producto = oi.id_producto AND pi.f_activo = 1
     AND pi.n_aplica IN ('SIEMPRE', v_consumo)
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
                CONCAT('Cierre orden #', p_id_orden, IF(v_consumo = 'AQUI', ' (aqui)', ' (llevar)')),
                COALESCE(p_usuario, 'sistema')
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


-- ═══════════════════════════════════════════════════════════════
-- 4. sp_gestion_recetas — parte de la definicion viva (2026-12-02).
--    Cambian 1, 2 y 3; nuevos 11 y 12. 4-10 identicos.
-- ═══════════════════════════════════════════════════════════════
DROP PROCEDURE IF EXISTS sp_gestion_recetas;

DELIMITER ;;

CREATE PROCEDURE sp_gestion_recetas(
    IN p_tipo_proceso        TINYINT,
    IN p_id_producto         INT,
    IN p_id_insumo           INT,
    IN p_cantidad_requerida  DECIMAL(10,3),
    IN p_id_producto_insumo  INT,
    IN p_aplica              VARCHAR(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci
)
BEGIN
    DECLARE v_aplica   VARCHAR(10) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
    DECLARE v_producto INT;
    DECLARE v_insumo   INT;
    DECLARE v_total    INT DEFAULT 0;
    DECLARE v_omitidas INT DEFAULT 0;

    DECLARE EXIT HANDLER FOR SQLEXCEPTION
    BEGIN
        SELECT -1 AS resultado, 'Error interno en sp_gestion_recetas' AS mensaje;
    END;

    SET v_aplica = UPPER(TRIM(COALESCE(p_aplica, '')));

    IF p_tipo_proceso = 1 THEN
        SELECT pi.id_producto_insumo, pi.id_producto, p.n_nombre_producto AS producto,
            pi.id_insumo, i.n_nombre AS insumo, ci.n_nombre AS categoria_insumo,
            pi.cantidad_requerida, pi.n_aplica, um.n_nombre AS unidad_medida,
            um.n_abreviacion AS abreviacion, i.stock_actual, pi.f_activo
        FROM producto_insumo pi
        JOIN producto p          ON p.id_producto         = pi.id_producto
        JOIN insumo i            ON i.id_insumo            = pi.id_insumo
        JOIN categoria_insumo ci ON ci.id_categoria_insumo = i.id_categoria_insumo
        JOIN unidad_medida um    ON um.id_unidad_medida     = i.id_unidad_medida
        WHERE pi.id_producto = p_id_producto AND pi.f_activo = 1
        ORDER BY FIELD(pi.n_aplica, 'SIEMPRE', 'LLEVAR', 'AQUI'), ci.n_nombre, i.n_nombre;

    ELSEIF p_tipo_proceso = 2 THEN
        IF v_aplica = '' THEN SET v_aplica = 'SIEMPRE'; END IF;
        IF v_aplica NOT IN ('SIEMPRE', 'LLEVAR', 'AQUI') THEN
            SELECT 0 AS resultado, 'Elige cuándo se descuenta: siempre, para llevar o para comer aquí' AS mensaje;
        ELSEIF EXISTS (SELECT 1 FROM producto_insumo
                       WHERE id_producto = p_id_producto AND id_insumo = p_id_insumo AND f_activo = 1
                         AND (n_aplica = v_aplica OR n_aplica = 'SIEMPRE' OR v_aplica = 'SIEMPRE')) THEN
            SELECT 0 AS resultado, 'Este insumo ya esta en la receta del producto' AS mensaje;
        ELSE
            INSERT INTO producto_insumo (id_producto, id_insumo, cantidad_requerida, n_aplica)
            VALUES (p_id_producto, p_id_insumo, p_cantidad_requerida, v_aplica);
            SELECT 1 AS resultado, 'Insumo agregado a la receta' AS mensaje, LAST_INSERT_ID() AS id_producto_insumo;
        END IF;

    ELSEIF p_tipo_proceso = 3 THEN
        -- Sin p_aplica conserva el que tenia (llamadas viejas).
        SELECT id_producto, id_insumo, IF(v_aplica = '', n_aplica, v_aplica)
          INTO v_producto, v_insumo, v_aplica
          FROM producto_insumo WHERE id_producto_insumo = p_id_producto_insumo;

        IF v_aplica NOT IN ('SIEMPRE', 'LLEVAR', 'AQUI') THEN
            SELECT 0 AS resultado, 'Elige cuándo se descuenta: siempre, para llevar o para comer aquí' AS mensaje;
        ELSEIF EXISTS (SELECT 1 FROM producto_insumo
                       WHERE id_producto = v_producto AND id_insumo = v_insumo AND f_activo = 1
                         AND id_producto_insumo <> p_id_producto_insumo
                         AND (n_aplica = v_aplica OR n_aplica = 'SIEMPRE' OR v_aplica = 'SIEMPRE')) THEN
            SELECT 0 AS resultado, 'Este insumo ya está en la receta para ese caso. Cambia o quita el otro renglón primero.' AS mensaje;
        ELSE
            UPDATE producto_insumo
               SET cantidad_requerida = COALESCE(p_cantidad_requerida, cantidad_requerida),
                   n_aplica = v_aplica
             WHERE id_producto_insumo = p_id_producto_insumo;
            SELECT 1 AS resultado, 'Receta actualizada' AS mensaje;
        END IF;

    ELSEIF p_tipo_proceso = 4 THEN
        UPDATE producto_insumo SET f_activo = 0 WHERE id_producto_insumo = p_id_producto_insumo;
        SELECT 1 AS resultado, 'Insumo eliminado de la receta' AS mensaje;

    ELSEIF p_tipo_proceso = 5 THEN
        SELECT p.id_producto, p.n_nombre_producto, c.n_nombre_categoria AS categoria,
            COUNT(pi.id_producto_insumo) AS total_insumos_receta
        FROM producto p
        JOIN categoria c ON c.id_categoria = p.id_categoria
        LEFT JOIN producto_insumo pi ON pi.id_producto = p.id_producto AND pi.f_activo = 1
        WHERE p.f_producto_activo = 1
        GROUP BY p.id_producto, p.n_nombre_producto, c.n_nombre_categoria
        ORDER BY c.n_nombre_categoria, p.n_nombre_producto;

    ELSEIF p_tipo_proceso = 6 THEN
        SELECT oi.id_opcion_insumo, oi.id_subcategoria_opcion,
            so.n_nombre_subcategoria_opciones AS nombre_opcion,
            oi.id_insumo, i.n_nombre AS insumo, ci.n_nombre AS categoria_insumo,
            oi.cantidad_requerida, um.n_nombre AS unidad_medida,
            um.n_abreviacion AS abreviacion, i.stock_actual, oi.f_activo
        FROM opcion_insumo oi
        JOIN subcategoria_opcion so ON so.id_subcategoria_opcion = oi.id_subcategoria_opcion
        JOIN insumo i               ON i.id_insumo               = oi.id_insumo
        JOIN categoria_insumo ci    ON ci.id_categoria_insumo    = i.id_categoria_insumo
        JOIN unidad_medida um       ON um.id_unidad_medida        = i.id_unidad_medida
        WHERE oi.id_subcategoria_opcion = p_id_producto AND oi.f_activo = 1
        ORDER BY ci.n_nombre, i.n_nombre;

    ELSEIF p_tipo_proceso = 7 THEN
        IF EXISTS (SELECT 1 FROM opcion_insumo WHERE id_subcategoria_opcion = p_id_producto AND id_insumo = p_id_insumo AND f_activo = 1) THEN
            SELECT 0 AS resultado, 'Este insumo ya esta en la receta del extra' AS mensaje;
        ELSE
            INSERT INTO opcion_insumo (id_subcategoria_opcion, id_insumo, cantidad_requerida) VALUES (p_id_producto, p_id_insumo, p_cantidad_requerida);
            SELECT 1 AS resultado, 'Insumo agregado al extra' AS mensaje;
        END IF;

    ELSEIF p_tipo_proceso = 8 THEN
        UPDATE opcion_insumo SET cantidad_requerida = p_cantidad_requerida WHERE id_opcion_insumo = p_id_producto_insumo;
        SELECT 1 AS resultado, 'Cantidad actualizada' AS mensaje;

    ELSEIF p_tipo_proceso = 9 THEN
        UPDATE opcion_insumo SET f_activo = 0 WHERE id_opcion_insumo = p_id_producto_insumo;
        SELECT 1 AS resultado, 'Insumo eliminado del extra' AS mensaje;

    ELSEIF p_tipo_proceso = 10 THEN
        SELECT so.id_subcategoria_opcion, so.n_nombre_subcategoria_opciones AS nombre_opcion,
            s.n_nombre_subcategoria AS subcategoria,
            COUNT(oi.id_opcion_insumo) AS total_insumos_receta
        FROM subcategoria_opcion so
        JOIN subcategoria s ON s.id_subcategoria = so.id_subcategoria
        LEFT JOIN opcion_insumo oi ON oi.id_subcategoria_opcion = so.id_subcategoria_opcion AND oi.f_activo = 1
        GROUP BY so.id_subcategoria_opcion, so.n_nombre_subcategoria_opciones, s.n_nombre_subcategoria
        ORDER BY s.n_nombre_subcategoria, so.n_nombre_subcategoria_opciones;

    ELSEIF p_tipo_proceso = 11 THEN
        -- Todas las recetas que llevan el insumo pasan a v_aplica.
        -- Se omiten los productos que lo tienen en dos renglones
        -- (aqui y llevar): juntarlos los dejaria repetidos.
        IF v_aplica NOT IN ('SIEMPRE', 'LLEVAR', 'AQUI') THEN
            SELECT 0 AS resultado, 'Elige cuándo se descuenta: siempre, para llevar o para comer aquí' AS mensaje;
        ELSE
            SELECT COUNT(*) INTO v_omitidas FROM (
                SELECT id_producto FROM producto_insumo
                WHERE id_insumo = p_id_insumo AND f_activo = 1
                GROUP BY id_producto HAVING COUNT(*) > 1) d;

            UPDATE producto_insumo pi
            JOIN (SELECT id_producto FROM producto_insumo
                  WHERE id_insumo = p_id_insumo AND f_activo = 1
                  GROUP BY id_producto HAVING COUNT(*) = 1) u ON u.id_producto = pi.id_producto
               SET pi.n_aplica = v_aplica
             WHERE pi.id_insumo = p_id_insumo AND pi.f_activo = 1;

            SELECT COUNT(*) INTO v_total FROM producto_insumo
             WHERE id_insumo = p_id_insumo AND f_activo = 1 AND n_aplica = v_aplica;

            SELECT 1 AS resultado,
                   CONCAT('Quedó así en ', v_total, IF(v_total = 1, ' receta.', ' recetas.'),
                          IF(v_omitidas = 0, '',
                             IF(v_omitidas = 1,
                                ' 1 receta lo tiene separado para aquí y para llevar; esa no se cambió.',
                                CONCAT(' ', v_omitidas, ' recetas lo tienen separado para aquí y para llevar; esas no se cambiaron.')))) AS mensaje,
                   v_total AS total, v_omitidas AS omitidas;
        END IF;

    ELSEIF p_tipo_proceso = 12 THEN
        SELECT COUNT(*) AS total,
               SUM(n_aplica = 'SIEMPRE') AS siempre,
               SUM(n_aplica = 'LLEVAR')  AS llevar,
               SUM(n_aplica = 'AQUI')    AS aqui
        FROM producto_insumo
        WHERE id_insumo = p_id_insumo AND f_activo = 1;

    END IF;

END ;;

DELIMITER ;
