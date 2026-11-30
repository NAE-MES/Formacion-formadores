begin;

insert into calls (
  call_id, code, name, description, status, opens_at, closes_at,
  created_at, created_by, updated_at, updated_by
) values (
  'call_fdf_2026', 'FDF-2026', 'Formación de Formadores 2026',
  'Convocatoria histórica migrada desde el sistema FdF 2026.', 'CLOSED',
  null, '2026-08-26T23:59:59-04:00', now(), 'DATA_MIGRATION', now(), 'DATA_MIGRATION'
) on conflict (call_id) do nothing;

insert into applications (
  application_id, call_id, candidate_id, status, note,
  created_at, created_by, updated_at, updated_by
)
select
  'application_fdf_2026_' || md5(c.candidate_id),
  'call_fdf_2026', c.candidate_id, 'RECEIVED',
  'Postulación histórica creada durante la migración.',
  c.created_at, 'DATA_MIGRATION', c.updated_at, 'DATA_MIGRATION'
from candidates c
where exists (select 1 from submissions s where s.candidate_id = c.candidate_id)
on conflict (call_id, candidate_id) do nothing;

insert into application_submissions (
  application_submission_id, application_id, submission_id, association_type,
  associated_at, associated_by, note
)
select
  'application_submission_' || md5(s.submission_id),
  a.application_id, s.submission_id, 'MIGRATED', now(), 'DATA_MIGRATION',
  'Asociación histórica por candidate_id.'
from submissions s
join applications a on a.call_id = 'call_fdf_2026' and a.candidate_id = s.candidate_id
on conflict (submission_id) do nothing;

insert into activities (
  activity_id, activity_type, title, description, status, region, venue, room,
  starts_at, ends_at, timezone, modality, meeting_url, public_visible,
  created_at, created_by, updated_at, updated_by
)
select
  'activity_legacy_' || w.workshop_id, 'WORKSHOP', w.title, w.general_info,
  case when w.ends_at < now() then 'COMPLETED' else 'SCHEDULED' end,
  w.region, w.venue, w.room, w.starts_at, w.ends_at, w.timezone,
  w.modality, w.meet_url, true, w.updated_at, 'DATA_MIGRATION', w.updated_at, 'DATA_MIGRATION'
from workshops w
on conflict (activity_id) do nothing;

insert into activity_agenda_items (
  activity_agenda_item_id, activity_id, position, time_range, title,
  description, updated_at, updated_by
)
select
  'activity_agenda_legacy_' || wai.agenda_item_id,
  'activity_legacy_' || wai.workshop_id, wai.position, wai.time_range,
  wai.title, wai.description, wai.updated_at, 'DATA_MIGRATION'
from workshop_agenda_items wai
on conflict (activity_agenda_item_id) do nothing;

insert into library_folders (
  library_folder_id, parent_folder_id, name, description, position, visible,
  created_at, created_by, updated_at, updated_by
) values (
  'folder_fdf_legacy', null, 'Bibliografía FdF',
  'Materiales históricos migrados desde los talleres FdF.', 0, true,
  now(), 'DATA_MIGRATION', now(), 'DATA_MIGRATION'
) on conflict (library_folder_id) do nothing;

insert into library_resources (
  library_resource_id, library_folder_id, title, description, resource_type,
  original_name, storage_reference, public_url, version_label, status, visible,
  created_at, created_by, updated_at, updated_by
)
select distinct on (coalesce(nullif(wm.url, ''), wm.title))
  'resource_legacy_' || md5(coalesce(nullif(wm.url, ''), wm.title)),
  'folder_fdf_legacy', wm.title, wm.description, wm.material_type,
  case when wm.url = '' then '' else regexp_replace(wm.url, '^.*/', '') end,
  wm.url, wm.url, '', 'ACTIVE', wm.visible,
  wm.updated_at, 'DATA_MIGRATION', wm.updated_at, 'DATA_MIGRATION'
from workshop_materials wm
order by coalesce(nullif(wm.url, ''), wm.title), wm.updated_at desc
on conflict (library_resource_id) do nothing;

insert into activity_resources (
  activity_resource_id, activity_id, library_resource_id, position, visible,
  associated_at, associated_by
)
select
  'activity_resource_legacy_' || md5(wm.workshop_id || '|' || coalesce(nullif(wm.url, ''), wm.title)),
  'activity_legacy_' || wm.workshop_id,
  'resource_legacy_' || md5(coalesce(nullif(wm.url, ''), wm.title)),
  min(wm.position), bool_or(wm.visible), now(), 'DATA_MIGRATION'
from workshop_materials wm
group by wm.workshop_id, coalesce(nullif(wm.url, ''), wm.title)
on conflict (activity_id, library_resource_id) do nothing;

insert into people (
  person_id, first_name, last_names, identification_number, email, phone,
  province, municipality, institution, active,
  created_at, created_by, updated_at, updated_by
)
select
  'person_candidate_' || md5(c.candidate_id), c.first_name,
  trim(concat_ws(' ', nullif(c.second_name, ''), c.first_surname, c.second_surname)),
  c.identification_number, lower(c.email), '', c.province, '', '', true,
  c.created_at, 'DATA_MIGRATION', c.updated_at, 'DATA_MIGRATION'
from candidates c
on conflict (person_id) do nothing;

insert into person_source_links (
  person_source_link_id, person_id, source_type, source_id, linked_at, linked_by
)
select
  'person_source_candidate_' || md5(c.candidate_id),
  'person_candidate_' || md5(c.candidate_id), 'CANDIDATE', c.candidate_id,
  now(), 'DATA_MIGRATION'
from candidates c
on conflict (source_type, source_id) do nothing;

insert into people (
  person_id, first_name, last_names, identification_number, email, phone,
  province, municipality, institution, active,
  created_at, created_by, updated_at, updated_by
)
select
  'person_registration_' || md5(wr.registration_id), wr.first_name, wr.last_names,
  '', lower(wr.email), wr.phone, wr.province, '', wr.institution, true,
  wr.created_at, 'DATA_MIGRATION', wr.updated_at, 'DATA_MIGRATION'
from workshop_registrations wr
where not exists (
  select 1 from candidates c
  where wr.email <> '' and lower(c.email) = lower(wr.email)
)
on conflict (person_id) do nothing;

insert into person_source_links (
  person_source_link_id, person_id, source_type, source_id, linked_at, linked_by
)
select
  'person_source_registration_' || md5(wr.registration_id),
  coalesce(
    (select 'person_candidate_' || md5(c.candidate_id)
     from candidates c where wr.email <> '' and lower(c.email) = lower(wr.email)
     order by c.updated_at desc limit 1),
    'person_registration_' || md5(wr.registration_id)
  ),
  'WORKSHOP_REGISTRATION', wr.registration_id, now(), 'DATA_MIGRATION'
from workshop_registrations wr
on conflict (source_type, source_id) do nothing;

insert into activity_enrollments (
  activity_enrollment_id, activity_id, person_id, participant_type, modality,
  status, note, enrolled_at, enrolled_by, updated_at, updated_by
)
select
  'enrollment_legacy_' || md5(wrp.workshop_id || '|' || wr.registration_id),
  'activity_legacy_' || wrp.workshop_id,
  psl.person_id, wr.participant_type, wrp.modality, 'ENROLLED',
  'Inscripción histórica migrada.', wr.registered_at, 'DATA_MIGRATION',
  wr.updated_at, 'DATA_MIGRATION'
from workshop_registration_participations wrp
join workshop_registrations wr on wr.registration_id = wrp.registration_id
join person_source_links psl
  on psl.source_type = 'WORKSHOP_REGISTRATION' and psl.source_id = wr.registration_id
on conflict (activity_id, person_id) do nothing;

insert into audit_events (
  audit_event_id, action, entity_type, entity_id, occurred_at,
  source_channel, actor, previous_value, new_value, reason
) values (
  'audit_general_platform_backfill_001', 'GENERAL_PLATFORM_BACKFILL_COMPLETED',
  'DataMigration', '001-general-platform-backfill', now(), 'MIGRATION',
  'DATA_MIGRATION', null, jsonb_build_object('version', 1),
  'Migración idempotente desde el modelo FdF 2026 al modelo general.'
) on conflict (audit_event_id) do nothing;

commit;
