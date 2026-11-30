create table if not exists candidates (
  candidate_id text primary key,
  first_name text not null default '',
  second_name text not null default '',
  first_surname text not null default '',
  second_surname text not null default '',
  identification_number text not null default '',
  email text not null default '',
  province text not null default '',
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create table if not exists submissions (
  submission_id text primary key,
  candidate_id text references candidates(candidate_id),
  source_channel text not null,
  source_reference text not null default '',
  received_at timestamptz not null,
  normalization_status text not null,
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create table if not exists calls (
  call_id text primary key,
  code text not null unique,
  name text not null,
  description text not null default '',
  status text not null default 'DRAFT',
  opens_at timestamptz,
  closes_at timestamptz,
  created_at timestamptz not null,
  created_by text not null,
  updated_at timestamptz not null,
  updated_by text not null
);

create table if not exists applications (
  application_id text primary key,
  call_id text not null references calls(call_id),
  candidate_id text not null references candidates(candidate_id),
  status text not null default 'RECEIVED',
  note text not null default '',
  created_at timestamptz not null,
  created_by text not null,
  updated_at timestamptz not null,
  updated_by text not null,
  unique (call_id, candidate_id)
);

create table if not exists application_submissions (
  application_submission_id text primary key,
  application_id text not null references applications(application_id) on delete cascade,
  submission_id text not null references submissions(submission_id),
  association_type text not null default 'MANUAL',
  associated_at timestamptz not null,
  associated_by text not null,
  note text not null default '',
  unique (submission_id)
);

create table if not exists submission_raws (
  submission_raw_id text primary key,
  submission_id text not null references submissions(submission_id),
  source_channel text not null,
  raw_payload jsonb not null,
  raw_hash text not null,
  received_at timestamptz not null
);

create table if not exists candidate_responses (
  candidate_response_id text primary key,
  candidate_id text not null references candidates(candidate_id),
  submission_id text not null references submissions(submission_id),
  field_code text not null,
  value jsonb not null
);

create table if not exists documents (
  document_id text primary key,
  candidate_id text not null references candidates(candidate_id),
  document_type text not null,
  source_channel text not null,
  original_name text not null default '',
  storage_reference text not null default '',
  received_at timestamptz not null,
  status text not null,
  reviewed_at timestamptz,
  reviewed_by text not null default ''
);

create table if not exists normalization_issues (
  normalization_issue_id text primary key,
  submission_id text not null,
  candidate_id text not null default '',
  field_code text not null default '',
  code text not null,
  severity text not null,
  message text not null,
  created_at timestamptz not null,
  review_status text not null default 'OPEN',
  review_note text not null default '',
  reviewed_at timestamptz,
  reviewed_by text not null default ''
);

create table if not exists audit_events (
  audit_event_id text primary key,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  occurred_at timestamptz not null,
  source_channel text not null default '',
  actor text not null,
  previous_value jsonb,
  new_value jsonb,
  reason text not null default ''
);

create table if not exists eligibility_assessments (
  eligibility_assessment_id text primary key,
  candidate_id text not null references candidates(candidate_id),
  submission_id text not null references submissions(submission_id),
  assessment_scope text not null,
  rule_version text not null,
  status text not null,
  check_results jsonb not null,
  assessed_at timestamptz not null,
  assessed_by text not null,
  manual_status text not null default '',
  manual_note text not null default '',
  reviewed_at timestamptz,
  reviewed_by text not null default ''
);

create table if not exists criterion_evaluations (
  criterion_evaluation_id text primary key,
  candidate_id text not null references candidates(candidate_id),
  submission_id text not null references submissions(submission_id),
  criterion_id text not null,
  criterion_label text not null,
  weight_percent numeric(5,2),
  score numeric(8,2),
  status text not null,
  evidence_summary text not null default '',
  evaluator_note text not null default '',
  evaluated_at timestamptz not null,
  evaluated_by text not null
);

create table if not exists evaluation_results (
  evaluation_result_id text primary key,
  candidate_id text not null references candidates(candidate_id),
  submission_id text not null references submissions(submission_id),
  status text not null,
  completed_criteria integer not null default 0,
  total_criteria integer not null default 0,
  total_score numeric(8,2),
  rule_version text not null default '',
  calculation_method text not null default '',
  validation_status text not null default 'PENDING_TECHNICAL_VALIDATION',
  validation_note text not null default '',
  validated_at timestamptz,
  validated_by text not null default '',
  calculated_at timestamptz not null,
  calculated_by text not null,
  notes text not null default ''
);

create table if not exists admin_users (
  admin_user_id text primary key,
  username text not null unique,
  password_hash text not null,
  role text not null,
  active boolean not null default true,
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create table if not exists admin_sessions (
  admin_session_id text primary key,
  admin_user_id text not null references admin_users(admin_user_id),
  session_token_hash text not null unique,
  created_at timestamptz not null,
  expires_at timestamptz not null,
  revoked_at timestamptz
);

create table if not exists proposal_entries (
  proposal_entry_id text primary key,
  candidate_id text not null references candidates(candidate_id),
  submission_id text not null references submissions(submission_id),
  evaluation_result_id text not null references evaluation_results(evaluation_result_id),
  proposal_status text not null,
  proposal_note text not null default '',
  proposed_at timestamptz not null,
  proposed_by text not null,
  updated_at timestamptz not null,
  updated_by text not null
);

create table if not exists workshops (
  workshop_id text primary key,
  title text not null,
  region text not null,
  venue text not null default '',
  room text not null default '',
  starts_at timestamptz,
  ends_at timestamptz,
  timezone text not null default 'America/Havana',
  modality text not null default 'Presencial y virtual',
  meet_url text not null default '',
  general_info text not null default '',
  updated_at timestamptz not null,
  updated_by text not null default ''
);

create table if not exists workshop_agenda_items (
  agenda_item_id text primary key,
  workshop_id text not null references workshops(workshop_id) on delete cascade,
  position integer not null,
  time_range text not null default '',
  title text not null,
  description text not null default '',
  updated_at timestamptz not null,
  updated_by text not null default ''
);

create table if not exists workshop_materials (
  material_id text primary key,
  workshop_id text not null references workshops(workshop_id) on delete cascade,
  title text not null,
  description text not null default '',
  material_type text not null default '',
  url text not null default '',
  visible boolean not null default true,
  position integer not null default 0,
  updated_at timestamptz not null,
  updated_by text not null default ''
);

create table if not exists workshop_registrations (
  registration_id text primary key,
  source_channel text not null,
  source_reference text not null unique,
  raw_payload jsonb not null,
  registered_at timestamptz not null,
  first_name text not null default '',
  last_names text not null default '',
  gender text not null default '',
  age_range text not null default '',
  phone text not null default '',
  email text not null default '',
  institution text not null default '',
  position_title text not null default '',
  province text not null default '',
  participant_type text not null default '',
  data_consent text not null default '',
  image_consent text not null default '',
  created_at timestamptz not null,
  updated_at timestamptz not null
);

create table if not exists workshop_registration_participations (
  participation_id text primary key,
  registration_id text not null references workshop_registrations(registration_id) on delete cascade,
  workshop_id text not null references workshops(workshop_id) on delete cascade,
  modality text not null,
  unique (registration_id, workshop_id)
);

create table if not exists activities (
  activity_id text primary key,
  activity_type text not null default 'WORKSHOP',
  title text not null,
  description text not null default '',
  status text not null default 'DRAFT',
  region text not null default '',
  venue text not null default '',
  room text not null default '',
  starts_at timestamptz,
  ends_at timestamptz,
  timezone text not null default 'America/Havana',
  modality text not null default '',
  meeting_url text not null default '',
  public_visible boolean not null default false,
  created_at timestamptz not null,
  created_by text not null,
  updated_at timestamptz not null,
  updated_by text not null
);

create table if not exists activity_agenda_items (
  activity_agenda_item_id text primary key,
  activity_id text not null references activities(activity_id) on delete cascade,
  position integer not null,
  time_range text not null default '',
  title text not null,
  description text not null default '',
  updated_at timestamptz not null,
  updated_by text not null,
  unique (activity_id, position)
);

create table if not exists library_folders (
  library_folder_id text primary key,
  parent_folder_id text references library_folders(library_folder_id) on delete restrict,
  name text not null,
  description text not null default '',
  position integer not null default 0,
  visible boolean not null default true,
  created_at timestamptz not null,
  created_by text not null,
  updated_at timestamptz not null,
  updated_by text not null,
  unique (parent_folder_id, name)
);

create table if not exists library_resources (
  library_resource_id text primary key,
  library_folder_id text references library_folders(library_folder_id) on delete restrict,
  title text not null,
  description text not null default '',
  resource_type text not null default '',
  original_name text not null default '',
  storage_reference text not null default '',
  public_url text not null default '',
  version_label text not null default '',
  status text not null default 'ACTIVE',
  visible boolean not null default true,
  created_at timestamptz not null,
  created_by text not null,
  updated_at timestamptz not null,
  updated_by text not null
);

create table if not exists activity_resources (
  activity_resource_id text primary key,
  activity_id text not null references activities(activity_id) on delete cascade,
  library_resource_id text not null references library_resources(library_resource_id) on delete cascade,
  position integer not null default 0,
  visible boolean not null default true,
  associated_at timestamptz not null,
  associated_by text not null,
  unique (activity_id, library_resource_id)
);

create table if not exists people (
  person_id text primary key,
  first_name text not null default '',
  last_names text not null default '',
  identification_number text not null default '',
  email text not null default '',
  phone text not null default '',
  province text not null default '',
  municipality text not null default '',
  institution text not null default '',
  active boolean not null default true,
  created_at timestamptz not null,
  created_by text not null,
  updated_at timestamptz not null,
  updated_by text not null
);

create table if not exists person_source_links (
  person_source_link_id text primary key,
  person_id text not null references people(person_id) on delete cascade,
  source_type text not null,
  source_id text not null,
  linked_at timestamptz not null,
  linked_by text not null,
  unique (source_type, source_id)
);

create table if not exists activity_enrollments (
  activity_enrollment_id text primary key,
  activity_id text not null references activities(activity_id) on delete cascade,
  person_id text not null references people(person_id),
  participant_type text not null default 'STUDENT',
  modality text not null default '',
  status text not null default 'ENROLLED',
  note text not null default '',
  enrolled_at timestamptz not null,
  enrolled_by text not null,
  updated_at timestamptz not null,
  updated_by text not null,
  unique (activity_id, person_id)
);

create table if not exists academic_assessments (
  academic_assessment_id text primary key,
  activity_id text not null references activities(activity_id) on delete cascade,
  title text not null,
  description text not null default '',
  maximum_score numeric(8,2),
  weight_percent numeric(5,2),
  required boolean not null default true,
  position integer not null default 0,
  status text not null default 'ACTIVE',
  created_at timestamptz not null,
  created_by text not null,
  updated_at timestamptz not null,
  updated_by text not null
);

create table if not exists academic_grades (
  academic_grade_id text primary key,
  activity_enrollment_id text not null references activity_enrollments(activity_enrollment_id) on delete cascade,
  academic_assessment_id text not null references academic_assessments(academic_assessment_id) on delete cascade,
  score numeric(8,2),
  status text not null default 'PENDING',
  feedback text not null default '',
  graded_at timestamptz,
  graded_by text not null default '',
  updated_at timestamptz not null,
  updated_by text not null,
  unique (activity_enrollment_id, academic_assessment_id)
);

create table if not exists academic_completion_results (
  academic_completion_result_id text primary key,
  activity_enrollment_id text not null unique references activity_enrollments(activity_enrollment_id) on delete cascade,
  final_score numeric(8,2),
  result_status text not null default 'PENDING',
  decision_note text not null default '',
  decided_at timestamptz,
  decided_by text not null default '',
  updated_at timestamptz not null,
  updated_by text not null
);

create index if not exists idx_submissions_candidate_id on submissions(candidate_id);
create index if not exists idx_applications_call_id on applications(call_id);
create index if not exists idx_applications_candidate_id on applications(candidate_id);
create index if not exists idx_application_submissions_application_id on application_submissions(application_id);
create index if not exists idx_candidate_responses_candidate_id on candidate_responses(candidate_id);
create index if not exists idx_documents_candidate_id on documents(candidate_id);
create index if not exists idx_normalization_issues_submission_id on normalization_issues(submission_id);
create index if not exists idx_eligibility_assessments_submission_id on eligibility_assessments(submission_id);
create index if not exists idx_eligibility_assessments_candidate_id on eligibility_assessments(candidate_id);
create index if not exists idx_criterion_evaluations_submission_id on criterion_evaluations(submission_id);
create index if not exists idx_criterion_evaluations_candidate_id on criterion_evaluations(candidate_id);
create index if not exists idx_evaluation_results_submission_id on evaluation_results(submission_id);
create index if not exists idx_evaluation_results_candidate_id on evaluation_results(candidate_id);
create index if not exists idx_admin_sessions_token_hash on admin_sessions(session_token_hash);
create index if not exists idx_admin_sessions_user_id on admin_sessions(admin_user_id);
create index if not exists idx_proposal_entries_submission_id on proposal_entries(submission_id);
create index if not exists idx_proposal_entries_candidate_id on proposal_entries(candidate_id);
create index if not exists idx_proposal_entries_evaluation_result_id on proposal_entries(evaluation_result_id);
create index if not exists idx_workshop_agenda_items_workshop_id on workshop_agenda_items(workshop_id);
create index if not exists idx_workshop_materials_workshop_id on workshop_materials(workshop_id);
create index if not exists idx_workshop_registrations_email on workshop_registrations(email);
create index if not exists idx_workshop_registrations_registered_at on workshop_registrations(registered_at);
create index if not exists idx_workshop_registration_participations_workshop_id on workshop_registration_participations(workshop_id);
create index if not exists idx_activities_starts_at on activities(starts_at);
create index if not exists idx_activity_agenda_items_activity_id on activity_agenda_items(activity_id);
create index if not exists idx_library_folders_parent_id on library_folders(parent_folder_id);
create unique index if not exists uq_library_folders_parent_name
  on library_folders (coalesce(parent_folder_id, ''), lower(name));
create index if not exists idx_library_resources_folder_id on library_resources(library_folder_id);
create index if not exists idx_activity_resources_activity_id on activity_resources(activity_id);
create index if not exists idx_activity_resources_resource_id on activity_resources(library_resource_id);
create index if not exists idx_people_email on people(lower(email));
create index if not exists idx_people_identification on people(identification_number);
create index if not exists idx_person_source_links_person_id on person_source_links(person_id);
create index if not exists idx_activity_enrollments_activity_id on activity_enrollments(activity_id);
create index if not exists idx_activity_enrollments_person_id on activity_enrollments(person_id);
create index if not exists idx_academic_assessments_activity_id on academic_assessments(activity_id);
create index if not exists idx_academic_grades_enrollment_id on academic_grades(activity_enrollment_id);

alter table documents add column if not exists reviewed_at timestamptz;
alter table documents add column if not exists reviewed_by text not null default '';
alter table normalization_issues add column if not exists review_status text not null default 'OPEN';
alter table normalization_issues add column if not exists review_note text not null default '';
alter table normalization_issues add column if not exists reviewed_at timestamptz;
alter table normalization_issues add column if not exists reviewed_by text not null default '';
alter table eligibility_assessments add column if not exists manual_status text not null default '';
alter table eligibility_assessments add column if not exists manual_note text not null default '';
alter table eligibility_assessments add column if not exists reviewed_at timestamptz;
alter table eligibility_assessments add column if not exists reviewed_by text not null default '';
alter table evaluation_results add column if not exists total_score numeric(8,2);
alter table evaluation_results add column if not exists rule_version text not null default '';
alter table evaluation_results add column if not exists calculation_method text not null default '';
alter table evaluation_results add column if not exists validation_status text not null default 'PENDING_TECHNICAL_VALIDATION';
alter table evaluation_results add column if not exists validation_note text not null default '';
alter table evaluation_results add column if not exists validated_at timestamptz;
alter table evaluation_results add column if not exists validated_by text not null default '';
