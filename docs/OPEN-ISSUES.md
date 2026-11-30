# Open Issues

## OI-001 - Puntuacion de genero segun Anexo 1

Fuentes: `docs/oficiales/anexo-1-matriz-calificacion.pdf`,
`docs/oficiales/anexo-2-formulario-postulacion.pdf`.

Conflicto resuelto: existia discrepancia entre `Hombre = 5` en Anexo 1 y
`Hombre = 10` en Anexo 2.

Decision: se adopta Anexo 1 como fuente aplicable para puntuacion:
`Mujer = 10`, `Hombre = 5`, `No aporta informacion = 0`.

Impacto: el motor de evaluacion de inclusion/genero puede automatizar `FDF-35`
con esa regla. No implica ranking ni decision final.

Estado: cerrado por decision registrada el 2026-08-20.

## OI-002 - Plazo exacto de subsanacion

Fuentes: documentos oficiales y configuracion operativa.

Conflicto: el plazo se describe como breve, pero no queda cerrado como parametro definitivo.

Impacto: admisibilidad y gestion documental Sprint 2.

Estado: pendiente de decision del Equipo Tecnico.

## OI-003 - Codigos FDF en HTML offline

Fuentes: regla funcional de no mostrar codigos al postulante y `docs/oficiales/formulario-postulacion-via-offline.html`.

Observacion: los codigos `FDF-xx` aparecen como atributos tecnicos `data-code` y `name`. No se observan como texto visible principal, pero pueden verse inspeccionando el HTML.

Impacto: no bloquea ingestión. Cualquier cambio al HTML offline esta fuera del alcance de Sprint 1.

Estado: pendiente de criterio del Equipo Tecnico/operacional si se requiere ocultamiento tecnico adicional.

## OI-004 - Errata visible en FDF-17

Fuentes: `13_Formulario_Publico` y formulario offline.

Observacion: el texto publico de FDF-17 contiene `carfo`.

Impacto: instrumento publico. No se corrige en Sprint 1 porque implicaria cambiar texto funcional visible.

Estado: pendiente de decision/correccion oficial.

## OI-005 - Terminologia final de estados de admisibilidad

Fuentes: roadmap tecnico, README/HOWTO y documentos oficiales.

Observacion: Sprint 2 usa estados operativos preliminares para no sustituir la decision del Equipo Tecnico ni cerrar reglas de subsanacion.

Impacto: antes de operar admisibilidad final debe aprobarse la nomenclatura definitiva y su efecto sobre evaluacion.

Estado: pendiente de decision del Equipo Tecnico.

## OI-006 - Google Form publicado y texto visible de FDF-17

Fuentes: Google Form publicado, `config/fdf-2026-public-schema.json` y decision
del 19/08/2026.

Observacion: operativamente `FDF-17` deja de bloquear en el backend. Si el
Google Form publicado mantiene la carga de carta aval como obligatoria o sigue
mostrando `(Campo obligatorio)`, las personas sin carta no podran enviar por la
via principal o veran un texto contradictorio.

Impacto: afecta la captura por Google Forms antes de llegar al API. No afecta
la ingesta backend ni la via offline cuando el payload llega sin carta.

Estado: pendiente de ajuste operativo del Google Form por el responsable del
instrumento, si se autoriza modificar esa configuracion visible.

## OI-007 - Politica de evaluacion academica

Fuentes: solicitud de generalizacion del sistema del 29/11/2026.

Observacion: se requiere registrar notas y clasificar participantes como aprobados
o no aprobados, pero no se ha definido una escala comun, nota minima, instrumentos
obligatorios, ponderaciones ni reglas para ausencias o evaluaciones pendientes.

Impacto: el sistema conserva notas y permite una decision final manual auditada.
No calcula automaticamente la nota final ni asigna la categoria de aprobacion.

Estado: pendiente de decision funcional para cada programa o actividad.
