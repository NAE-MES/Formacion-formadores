begin;

do $$
begin
  if current_setting('fdf.environment', true) is distinct from 'LOCAL_VALIDATION' then
    raise exception 'Esta anonimización solo puede ejecutarse con fdf.environment=LOCAL_VALIDATION';
  end if;
end $$;

delete from admin_sessions;
delete from admin_users;

update candidates set
  first_name = 'Persona', second_name = '',
  first_surname = 'Prueba', second_surname = right(md5(candidate_id), 6),
  identification_number = 'SYN-' || upper(left(md5(candidate_id), 12)),
  email = 'persona-' || left(md5(candidate_id), 12) || '@example.test';

update submissions set source_reference = 'source-' || left(md5(submission_id), 16);
update submission_raws set raw_payload = jsonb_build_object(
  'anonymized', true, 'original_raw_hash', raw_hash, 'source_channel', source_channel
);
update candidate_responses set value = to_jsonb('ANONYMIZED'::text);
update documents set
  original_name = 'documento-' || left(md5(document_id), 12),
  storage_reference = 'anonymized://document/' || left(md5(document_id), 16);
update normalization_issues set message = 'Incidencia anonimizada para validación local.', review_note = '';
update eligibility_assessments set check_results = '[]'::jsonb, manual_note = '';
update criterion_evaluations set evidence_summary = '', evaluator_note = '';
update evaluation_results set validation_note = '', notes = '';
update proposal_entries set proposal_note = '';

update workshop_registrations set
  source_reference = 'registration-' || left(md5(registration_id), 16),
  raw_payload = jsonb_build_object('anonymized', true),
  first_name = 'Participante',
  last_names = 'Prueba ' || right(md5(registration_id), 6),
  phone = '',
  email = 'participante-' || left(md5(registration_id), 12) || '@example.test',
  institution = 'Institución sintética',
  position_title = 'Cargo sintético',
  data_consent = '',
  image_consent = '';

update people set
  first_name = 'Persona',
  last_names = 'Prueba ' || right(md5(person_id), 6),
  identification_number = 'SYN-' || upper(left(md5(person_id), 12)),
  email = 'persona-' || left(md5(person_id), 12) || '@example.test',
  phone = '', institution = 'Institución sintética';

update activity_enrollments set note = '';
update academic_grades set feedback = '';
update academic_completion_results set decision_note = '';

update audit_events set
  previous_value = null,
  new_value = jsonb_build_object('anonymized', true),
  reason = 'Evento anonimizado para validación local.',
  actor = case when actor = '' then '' else 'ANONYMIZED_ACTOR' end;

commit;
