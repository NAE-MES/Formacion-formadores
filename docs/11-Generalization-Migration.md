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

## Validación con copia de producción anonimizada

El 30/11/2026 se generó una salva nueva de producción, se verificó con
`pg_restore --list` y se restauró en una instancia PostgreSQL temporal local.
La copia original se eliminó después de ejecutar
`002-anonymize-local-validation.sql`. Solo se conservó fuera del repositorio el
dump anonimizado.

Conteos de origen observados:

- 275 candidatos y 275 envíos.
- 59 registros de participantes.
- 4 talleres.
- 127 asociaciones históricas de materiales.

Resultado de la migración:

- 275 postulaciones con sus envíos asociados.
- 4 actividades.
- 32 recursos únicos después de deduplicar URLs.
- 311 personas.
- 114 inscripciones en actividades.

Las comprobaciones de anonimización confirmaron cero correos no sintéticos en
candidatos y registros, cero RAW sin sustituir, cero referencias documentales
originales, cero valores de auditoría sin anonimizar y cero usuarios conservados.
La aplicación arrancó contra esa base y devolvió los mismos conteos mediante sus
APIs administrativas.

El script de anonimización exige explícitamente:

```text
PGOPTIONS=-c fdf.environment=LOCAL_VALIDATION
```

Sin esa marca aborta la transacción para impedir su uso accidental en producción.
