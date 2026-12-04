-- ============================================================================
-- 2026-12-04 · sp_gestion_usuarios: crear y editar usuarios daba
--   «Illegal mix of collations (utf8mb4_unicode_ci) y (utf8mb4_0900_ai_ci)».
-- La base de produccion tiene por defecto utf8mb4_0900_ai_ci, asi que los
-- parametros VARCHAR del procedimiento nacieron con esa collation, mientras
-- que sys_user usa utf8mb4_unicode_ci. Al comparar username/telefono contra
-- los parametros (procesos 3, 4, 6 y 7) MySQL no sabe cual usar.
-- Arreglo: el MISMO procedimiento, con los parametros de texto declarados en
-- utf8mb4_unicode_ci. La logica no cambia en nada.
-- Repetible. Reversa: volver a crearlo sin las clausulas COLLATE.
-- ============================================================================
DROP PROCEDURE IF EXISTS sp_gestion_usuarios;
DELIMITER $$
CREATE PROCEDURE `sp_gestion_usuarios`(
    IN  Vp_tipo_proceso  TINYINT,
    IN  Vusername        VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
    IN  Vpassword        VARCHAR(255) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
    IN  Vtelefono        VARCHAR(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci,
    IN  Vid_rol          INT,
    IN  Vid              INT
)
BEGIN
    DECLARE v_nuevoID     INT;
    DECLARE v_existe_user INT DEFAULT 0;
    DECLARE v_existe_tel  INT DEFAULT 0;
    DECLARE v_hash_config VARCHAR(255);

    IF Vp_tipo_proceso = 1 THEN
        SELECT u.id, u.username, u.telefono, u.id_rol,
               r.rol AS nombre_rol, r.description AS descripcion_rol
        FROM sys_user u
        INNER JOIN sys_roles_usuario r ON u.id_rol = r.id_rol
        ORDER BY u.id ASC;

    ELSEIF Vp_tipo_proceso = 2 THEN
        SELECT u.id, u.username, u.telefono, u.id_rol,
               r.rol AS nombre_rol, r.description AS descripcion_rol
        FROM sys_user u
        INNER JOIN sys_roles_usuario r ON u.id_rol = r.id_rol
        WHERE u.id = Vid LIMIT 1;

    ELSEIF Vp_tipo_proceso = 3 THEN
        SELECT COUNT(*) INTO v_existe_user FROM sys_user WHERE username = Vusername;
        SELECT COUNT(*) INTO v_existe_tel  FROM sys_user WHERE telefono = Vtelefono;
        IF v_existe_user > 0 THEN
            SELECT 1 AS resultado, 'El usuario ya esta en uso' AS mensaje, NULL AS nuevo_id;
        ELSEIF v_existe_tel > 0 THEN
            SELECT 2 AS resultado, 'El telefono ya esta registrado' AS mensaje, NULL AS nuevo_id;
        ELSE
            SELECT COALESCE(MAX(id), 0) + 1 INTO v_nuevoID FROM sys_user;
            INSERT INTO sys_user (id, username, password, telefono, id_rol)
            VALUES (v_nuevoID, Vusername, Vpassword, Vtelefono, Vid_rol);
            SELECT 0 AS resultado, 'Usuario creado correctamente' AS mensaje, v_nuevoID AS nuevo_id;
        END IF;

    ELSEIF Vp_tipo_proceso = 4 THEN
        SELECT COUNT(*) INTO v_existe_user FROM sys_user WHERE username = Vusername AND id <> Vid;
        SELECT COUNT(*) INTO v_existe_tel  FROM sys_user WHERE telefono = Vtelefono AND id <> Vid;
        IF v_existe_user > 0 THEN
            SELECT 1 AS resultado, 'El usuario ya esta en uso' AS mensaje;
        ELSEIF v_existe_tel > 0 THEN
            SELECT 2 AS resultado, 'El telefono ya registrado' AS mensaje;
        ELSE
            IF Vpassword IS NOT NULL AND Vpassword <> '' THEN
                UPDATE sys_user SET username=Vusername, password=Vpassword, telefono=Vtelefono, id_rol=Vid_rol WHERE id=Vid;
            ELSE
                UPDATE sys_user SET username=Vusername, telefono=Vtelefono, id_rol=Vid_rol WHERE id=Vid;
            END IF;
            SELECT 0 AS resultado, 'Usuario actualizado correctamente' AS mensaje;
        END IF;

    ELSEIF Vp_tipo_proceso = 5 THEN
        IF NOT EXISTS (SELECT 1 FROM sys_user WHERE id = Vid) THEN
            SELECT 3 AS resultado, 'Usuario no encontrado' AS mensaje;
        ELSE
            DELETE FROM sys_user WHERE id = Vid;
            SELECT 0 AS resultado, 'Usuario eliminado correctamente' AS mensaje;
        END IF;

    ELSEIF Vp_tipo_proceso = 6 THEN
        SELECT u.id, u.username, u.password, u.telefono, u.id_rol, r.rol AS nombre_rol
        FROM sys_user u
        INNER JOIN sys_roles_usuario r ON u.id_rol = r.id_rol
        WHERE u.username = Vusername LIMIT 1;

    ELSEIF Vp_tipo_proceso = 7 THEN
        SELECT CASE WHEN COUNT(*) = 0 THEN 1 ELSE 0 END AS disponible
        FROM sys_user WHERE username = Vusername AND (Vid = 0 OR id <> Vid);

    ELSEIF Vp_tipo_proceso = 8 THEN
        SELECT valor AS hash_config FROM sys_config
        WHERE clave = 'password_modulos' LIMIT 1;

    END IF;
END
$$
DELIMITER ;

SELECT parameter_name, collation_name FROM information_schema.parameters WHERE specific_schema = DATABASE() AND specific_name = 'sp_gestion_usuarios' AND collation_name IS NOT NULL;
