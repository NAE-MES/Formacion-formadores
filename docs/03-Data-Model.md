# 03 - Data Model

## Generalizacion incremental (iniciada en noviembre de 2026)

La separacion entre la postulacion logica y sus entregas se modela sin eliminar
las entidades originales:

- `Candidate`: persona normalizada existente. Se conserva durante la transicion.
- `Call`: convocatoria o proceso al que se puede postular una persona.
- `Application`: postulacion unica de un candidato a una convocatoria.
- `Submission`: entrega recibida por un canal. Una postulacion puede agrupar varias.
- `ApplicationSubmission`: asociacion auditada entre una entrega y su postulacion.

`Application` tiene unicidad por `call_id + candidate_id`. Cada `Submission` solo
puede estar asociada a una postulacion, pero puede ser reasociada manualmente con
auditoria cuando se compruebe un error. La reasociacion se rechaza si el candidato
normalizado del envio no coincide con el candidato de la postulacion.

Esta capa no modifica todavia la evaluacion de seleccion existente. Las proximas
capas previstas son actividades genericas, biblioteca documental independiente e
inscripcion/evaluacion academica.

## Actividades y biblioteca

La segunda capa general incorpora:

- `Activity`: actividad configurable con tipo, estado, fechas, modalidad y visibilidad.
- `ActivityAgendaItem`: agenda ordenada de una actividad.
- `LibraryFolder`: jerarquia independiente de carpetas.
- `LibraryResource`: referencia unica a un documento o recurso, con version y estado.
- `ActivityResource`: asociacion muchos a muchos entre actividades y recursos.

La biblioteca no depende del ciclo de vida de una actividad. El recurso se
actualiza una sola vez y todas las actividades asociadas reciben la nueva version.
Los `Workshop` actuales se conservan durante la migracion para no interrumpir la
web publica ni los registros existentes.

## Personas, inscripciones y evaluacion academica

La tercera capa diferencia la evaluacion del aprendizaje de la evaluacion usada
para seleccionar postulantes:

- `Person`: identidad transversal de una persona dentro de la plataforma.
- `PersonSourceLink`: enlace explicito con candidatos o registros preexistentes.
- `ActivityEnrollment`: participacion de una persona en una actividad.
- `AcademicAssessment`: instrumento evaluativo configurable por actividad.
- `AcademicGrade`: nota y retroalimentacion de una persona en un instrumento.
- `AcademicCompletionResult`: resultado final manual y auditado de la inscripcion.

Los resultados permitidos son `PENDING`, `APPROVED` y `NOT_APPROVED`. Guardar una
nota no cambia automaticamente el resultado. La escala, ponderaciones obligatorias
y nota minima permanecen pendientes de una decision funcional aprobada.

## Modelo implementado en Sprint 1

El modelo converge tres canales de entrada hacia un postulante unico:

- `Candidate`
- `Submission`
- `SubmissionRaw`
- `CandidateResponse`
- `Document`
- `NormalizationIssue`
- `DuplicateReview`
- `AuditEvent`

## Identificadores

- `submission_id`: hash estable derivado de `source_channel`, `source_reference` y payload RAW canonicalizado.
- `candidate_id`: hash estable derivado de identidad normalizada fuerte, principalmente numero de identificacion cuando existe.
- `source_reference`: identificador del origen. Ejemplos:
  - Google: timestamp/row id/respuesta externa si esta disponible.
  - Offline JSON: hash del payload exportado.
  - Offline manual: referencia controlada del correo o registro operativo.

## Separacion de datos

- RAW: se conserva exactamente como fue recibido.
- Normalizado: valores transformados por codigo `FDF-xx`.
- Evaluacion: captura manual separada del RAW y del dato normalizado.
- Decision final: pendiente para Sprint 7.
- Auditoria: eventos tecnicos sin copiar CV, Carta Aval ni datos personales completos.

## Preparacion para fases posteriores

El modelo reserva extension para:

- `RankingEntry`
- `FinalDecision`
- `Notification`

`CriterionEvaluation` y `EvaluationResult` ya existen como soporte de captura
manual. No contienen ranking, cupos ni decision final.

## Extension Sprint 2

Sprint 2 incorpora:

- `EligibilityAssessment`: evaluacion preliminar de completitud documental y declaraciones habilitantes configuradas.

Esta evaluacion usa el alcance `PRELIMINARY_OPERATIONAL_READINESS` y no representa una aprobacion final del Equipo Tecnico.

## Extension Sprint 3

Sprint 3 incorpora:

- `CriterionEvaluation`: revision humana por criterio tecnico.
- `EvaluationResult`: resumen operativo del avance de revision.

El estado de `EvaluationResult` indica avance de captura, no seleccion final.
