# 11 - Migración hacia la plataforma general

## Estado

La migración está preparada y validada únicamente en entorno local. No debe
ejecutarse en producción hasta completar la revisión de datos y una salva
verificada de PostgreSQL.

## Orden de ejecución

1. Aplicar `backend/db/schema.sql` para crear las tablas aditivas.
2. Ejecutar `backend/db/migrations/001-general-platform-backfill.sql`.
3. Comparar conteos y muestras entre las tablas originales y las nuevas.
4. Ejecutar la migración una segunda vez y confirmar que no inserta duplicados.
5. Probar la interfaz de Formación contra la base migrada.

## Correspondencias

- Candidatos y envíos se agrupan en la convocatoria `FDF-2026`.
- Cada taller existente se copia como una actividad con prefijo `activity_legacy_`.
- Los materiales se deduplican por URL, o por título cuando no existe URL.
- Cada candidato se enlaza a una `Person` mediante `CANDIDATE`.
- Los registros de talleres se enlazan mediante `WORKSHOP_REGISTRATION`.
- Si el correo de un registro coincide exactamente con un candidato, ambos se
  enlazan a la misma persona; el dato original no se elimina.
- Las participaciones existentes se copian como inscripciones a actividades.

## Garantías

- La migración no elimina ni actualiza las tablas originales.
- Todas las inserciones son idempotentes.
- Se registra el evento `GENERAL_PLATFORM_BACKFILL_COMPLETED`.
- No se crean notas ni resultados académicos inferidos.

## Validación local realizada

Se aplicó el esquema y la migración dos veces sobre PostgreSQL 18 temporal con
datos sintéticos. La segunda ejecución insertó cero registros y mantuvo una sola
convocatoria, postulación, asociación de envío, actividad, recurso, persona,
inscripción y evento de migración.
