-- ═══════════════════════════════════════════════════════════════
-- Reversa de 2026-12-04_personal.sql
--
-- OJO: borra los horarios, tareas, checadas y productos tomados del
-- personal. Respaldar antes si ya hay datos reales:
--   mysqldump … personal_horario_base personal_dia personal_festivo
--     personal_tarea personal_tarea_hecha personal_checada
--     personal_producto_excluido personal_producto_gratis
--     personal_producto_gratis_insumo
--
-- No devuelve el inventario de los productos tomados: esos
-- movimientos quedan en log_inventario como cualquier SALIDA.
--
-- El rol 7 solo se quita si ningun usuario lo tiene; si alguno lo
-- tiene, hay que cambiarle el rol primero en Usuarios.
--
-- Repetible: se puede correr dos veces sin error.
-- ═══════════════════════════════════════════════════════════════

DROP PROCEDURE IF EXISTS sp_personal_producto;
DROP PROCEDURE IF EXISTS sp_personal_checadas;
DROP PROCEDURE IF EXISTS sp_personal_tareas;
DROP PROCEDURE IF EXISTS sp_personal_horario;
DROP PROCEDURE IF EXISTS sp_personal_estado_rango;

DROP TABLE IF EXISTS personal_producto_gratis_insumo;
DROP TABLE IF EXISTS personal_producto_gratis;
DROP TABLE IF EXISTS personal_producto_excluido;
DROP TABLE IF EXISTS personal_checada;
DROP TABLE IF EXISTS personal_tarea_hecha;
DROP TABLE IF EXISTS personal_tarea;
DROP TABLE IF EXISTS personal_festivo;
DROP TABLE IF EXISTS personal_dia;
DROP TABLE IF EXISTS personal_horario_base;

DELETE FROM sys_roles_usuario
WHERE id_rol = 7 AND rol = 'Empleado'
  AND NOT EXISTS (SELECT 1 FROM sys_user WHERE id_rol = 7);

SELECT IF(EXISTS (SELECT 1 FROM sys_roles_usuario WHERE id_rol = 7),
          'El rol 7 sigue: hay usuarios con ese rol (o no es EMPLEADO).',
          'Rol 7 quitado.') AS aviso;
