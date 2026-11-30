class MemoryRepository {
  constructor() {
    this.candidates = new Map();
    this.submissions = new Map();
    this.calls = new Map();
    this.applications = new Map();
    this.applicationSubmissions = new Map();
    this.activities = new Map();
    this.activityAgendaItems = new Map();
    this.libraryFolders = new Map();
    this.libraryResources = new Map();
    this.activityResources = new Map();
    this.people = new Map();
    this.personSourceLinks = new Map();
    this.activityEnrollments = new Map();
    this.academicAssessments = new Map();
    this.academicGrades = new Map();
    this.academicCompletionResults = new Map();
    this.raws = new Map();
    this.responses = new Map();
    this.documents = new Map();
    this.issues = new Map();
    this.auditEvents = new Map();
    this.eligibilityAssessments = new Map();
    this.criterionEvaluations = new Map();
    this.evaluationResults = new Map();
    this.proposalEntries = new Map();
    this.adminUsers = new Map();
    this.adminSessions = new Map();
    this.workshops = new Map();
    this.workshopAgendaItems = new Map();
    this.workshopMaterials = new Map();
    this.workshopRegistrations = new Map();
    this.workshopRegistrationParticipations = new Map();
  }

  async saveImportedSubmission(imported) {
    const sameReference = Array.from(this.submissions.values()).find(submission =>
      imported.submission &&
      submission.source_channel === imported.submission.source_channel &&
      submission.source_reference === imported.submission.source_reference &&
      submission.submission_id !== imported.submission.submission_id
    );
    if (sameReference) {
      const rebound = rebindImportedSubmission(imported, sameReference.submission_id);
      if (rebound.candidate) this.candidates.set(rebound.candidate.candidate_id, rebound.candidate);
      if (rebound.submission) this.submissions.set(rebound.submission.submission_id, rebound.submission);
      if (rebound.raw) this.raws.set(rebound.raw.submission_raw_id, rebound.raw);
      for (const response of Array.from(this.responses.values())) {
        if (response.submission_id === rebound.submission.submission_id) {
          this.responses.delete(response.candidate_response_id);
        }
      }
      for (const issue of Array.from(this.issues.values())) {
        if (issue.submission_id === rebound.submission.submission_id) {
          this.issues.delete(issue.normalization_issue_id);
        }
      }
      for (const response of rebound.responses || []) this.responses.set(response.candidate_response_id, response);
      for (const document of rebound.documents || []) this.documents.set(document.document_id, document);
      for (const issue of rebound.issues || []) this.issues.set(issue.normalization_issue_id, issue);
      this.auditEvents.set(
        `audit_${this.auditEvents.size + 1}`,
        auditEvent('SUBMISSION_REPROCESSED', 'Submission', rebound.submission.submission_id, 'API', null, {
          normalization_status: rebound.submission.normalization_status,
        }, 'Same source reference reprocessed with updated payload.'),
      );
      return { status: 'REPROCESSED', imported: rebound };
    }

    if (this.submissions.has(imported.submission?.submission_id || imported.submission_id)) {
      return { status: 'REIMPORTED', imported };
    }

    if (imported.candidate) this.candidates.set(imported.candidate.candidate_id, imported.candidate);
    if (imported.submission) this.submissions.set(imported.submission.submission_id, imported.submission);
    if (imported.raw) this.raws.set(imported.raw.submission_raw_id, imported.raw);
    for (const response of imported.responses || []) this.responses.set(response.candidate_response_id, response);
    for (const document of imported.documents || []) this.documents.set(document.document_id, document);
    for (const issue of imported.issues || []) this.issues.set(issue.normalization_issue_id, issue);
    for (const event of imported.auditEvents || []) this.auditEvents.set(event.audit_event_id, event);

    return { status: imported.status, imported };
  }

  async getAdminSummary() {
    return {
      candidates: this.candidates.size,
      submissions: this.submissions.size,
      documents: this.documents.size,
      normalization_issues: this.issues.size,
      eligibility_assessments: this.eligibilityAssessments.size,
      eligibility_ready: Array.from(this.eligibilityAssessments.values())
        .filter(item => item.status === 'READY_FOR_TECHNICAL_REVIEW').length,
      eligibility_blocked: Array.from(this.eligibilityAssessments.values())
        .filter(item => item.status === 'BLOCKED_BY_MISSING_REQUIREMENTS').length,
      eligibility_review: Array.from(this.eligibilityAssessments.values())
        .filter(item => item.status === 'REQUIRES_MANUAL_REVIEW').length,
      evaluation_completed: Array.from(this.evaluationResults.values())
        .filter(item => item.status === 'COMPLETED').length,
      evaluation_in_progress: Array.from(this.evaluationResults.values())
        .filter(item => item.status === 'IN_PROGRESS').length,
      evaluation_needs_review: Array.from(this.evaluationResults.values())
        .filter(item => item.status === 'NEEDS_REVIEW').length,
      documents_needs_review: Array.from(this.documents.values())
        .filter(item => item.status === 'NEEDS_REVIEW').length,
      documents_rejected: Array.from(this.documents.values())
        .filter(item => item.status === 'REJECTED').length,
      open_issues: Array.from(this.issues.values())
        .filter(item => ['OPEN', 'NEEDS_SOURCE_REVIEW'].includes(item.review_status || 'OPEN')).length,
    };
  }

  async listCalls() {
    return Array.from(this.calls.values())
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)));
  }

  async createCall(payload, { actor } = {}) {
    const code = String(payload.code || '').trim().toUpperCase();
    const name = String(payload.name || '').trim();
    if (!code || !name) throw repositoryError(400, 'INVALID_CALL', 'Call code and name are required.');
    if (Array.from(this.calls.values()).some(item => item.code === code)) {
      throw repositoryError(409, 'CALL_CODE_EXISTS', 'Call code already exists.');
    }
    const now = new Date().toISOString();
    const call = {
      call_id: payload.call_id || `call_${stableHash(code)}`,
      code,
      name,
      description: String(payload.description || ''),
      status: payload.status || 'DRAFT',
      opens_at: payload.opens_at || null,
      closes_at: payload.closes_at || null,
      created_at: now,
      created_by: actor || 'ADMIN',
      updated_at: now,
      updated_by: actor || 'ADMIN',
    };
    this.calls.set(call.call_id, call);
    this.auditEvents.set(`audit_${this.auditEvents.size + 1}`, auditEvent(
      'CALL_CREATED', 'Call', call.call_id, actor, null, call, 'Call created.',
    ));
    return call;
  }

  async listApplications(callId = '') {
    return Array.from(this.applications.values())
      .filter(item => !callId || item.call_id === callId)
      .map(application => ({
        ...application,
        candidate: this.candidates.get(application.candidate_id) || null,
        submissions: Array.from(this.applicationSubmissions.values())
          .filter(link => link.application_id === application.application_id)
          .map(link => ({ ...link, submission: this.submissions.get(link.submission_id) || null }))
          .sort((a, b) => String(a.submission?.received_at || '').localeCompare(String(b.submission?.received_at || ''))),
      }))
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  }

  async createApplication(payload, { actor } = {}) {
    const call = this.calls.get(payload.call_id);
    const candidate = this.candidates.get(payload.candidate_id);
    if (!call) throw repositoryError(404, 'CALL_NOT_FOUND', 'Call not found.');
    if (!candidate) throw repositoryError(404, 'CANDIDATE_NOT_FOUND', 'Candidate not found.');
    const existing = Array.from(this.applications.values()).find(item =>
      item.call_id === payload.call_id && item.candidate_id === payload.candidate_id
    );
    if (existing) return existing;
    const now = new Date().toISOString();
    const application = {
      application_id: payload.application_id || `application_${stableHash(`${payload.call_id}|${payload.candidate_id}`)}`,
      call_id: payload.call_id,
      candidate_id: payload.candidate_id,
      status: payload.status || 'RECEIVED',
      note: String(payload.note || ''),
      created_at: now,
      created_by: actor || 'ADMIN',
      updated_at: now,
      updated_by: actor || 'ADMIN',
    };
    this.applications.set(application.application_id, application);
    this.auditEvents.set(`audit_${this.auditEvents.size + 1}`, auditEvent(
      'APPLICATION_CREATED', 'Application', application.application_id, actor, null, application, 'Application created.',
    ));
    return application;
  }

  async associateSubmission(applicationId, submissionId, { actor, note } = {}) {
    const application = this.applications.get(applicationId);
    const submission = this.submissions.get(submissionId);
    if (!application) throw repositoryError(404, 'APPLICATION_NOT_FOUND', 'Application not found.');
    if (!submission) throw repositoryError(404, 'SUBMISSION_NOT_FOUND', 'Submission not found.');
    if (submission.candidate_id && submission.candidate_id !== application.candidate_id) {
      throw repositoryError(409, 'CANDIDATE_MISMATCH', 'Submission belongs to a different candidate.');
    }
    const previous = Array.from(this.applicationSubmissions.values()).find(item => item.submission_id === submissionId) || null;
    if (previous) this.applicationSubmissions.delete(previous.application_submission_id);
    const link = {
      application_submission_id: `application_submission_${stableHash(submissionId)}`,
      application_id: applicationId,
      submission_id: submissionId,
      association_type: 'MANUAL',
      associated_at: new Date().toISOString(),
      associated_by: actor || 'ADMIN',
      note: String(note || ''),
    };
    this.applicationSubmissions.set(link.application_submission_id, link);
    this.auditEvents.set(`audit_${this.auditEvents.size + 1}`, auditEvent(
      previous ? 'APPLICATION_SUBMISSION_REASSOCIATED' : 'APPLICATION_SUBMISSION_ASSOCIATED',
      'ApplicationSubmission', link.application_submission_id, actor, previous, link, note,
    ));
    return link;
  }

  async listActivities() {
    return Array.from(this.activities.values())
      .sort((a, b) => String(a.starts_at || '').localeCompare(String(b.starts_at || '')) || a.title.localeCompare(b.title))
      .map(activity => ({
        ...activity,
        agenda: Array.from(this.activityAgendaItems.values())
          .filter(item => item.activity_id === activity.activity_id)
          .sort((a, b) => a.position - b.position),
        resources: Array.from(this.activityResources.values())
          .filter(item => item.activity_id === activity.activity_id)
          .map(link => ({ ...link, resource: this.libraryResources.get(link.library_resource_id) || null }))
          .sort((a, b) => a.position - b.position),
      }));
  }

  async saveActivity(payload, { actor } = {}) {
    const title = String(payload.title || '').trim();
    if (!title) throw repositoryError(400, 'INVALID_ACTIVITY', 'Activity title is required.');
    const now = new Date().toISOString();
    const activityId = payload.activity_id || `activity_${stableHash(`${title}|${now}`)}`;
    const previous = this.activities.get(activityId) || null;
    const activity = {
      activity_id: activityId,
      activity_type: String(payload.activity_type || previous?.activity_type || 'WORKSHOP'),
      title,
      description: String(payload.description ?? previous?.description ?? ''),
      status: String(payload.status || previous?.status || 'DRAFT'),
      region: String(payload.region ?? previous?.region ?? ''),
      venue: String(payload.venue ?? previous?.venue ?? ''),
      room: String(payload.room ?? previous?.room ?? ''),
      starts_at: payload.starts_at ?? previous?.starts_at ?? null,
      ends_at: payload.ends_at ?? previous?.ends_at ?? null,
      timezone: String(payload.timezone || previous?.timezone || 'America/Havana'),
      modality: String(payload.modality ?? previous?.modality ?? ''),
      meeting_url: String(payload.meeting_url ?? previous?.meeting_url ?? ''),
      public_visible: payload.public_visible ?? previous?.public_visible ?? false,
      created_at: previous?.created_at || now,
      created_by: previous?.created_by || actor || 'ADMIN',
      updated_at: now,
      updated_by: actor || 'ADMIN',
    };
    this.activities.set(activityId, activity);
    this.auditEvents.set(`audit_${this.auditEvents.size + 1}`, auditEvent(
      previous ? 'ACTIVITY_UPDATED' : 'ACTIVITY_CREATED', 'Activity', activityId, actor, previous, activity, 'Activity saved.',
    ));
    return activity;
  }

  async replaceActivityAgenda(activityId, items, { actor } = {}) {
    if (!this.activities.has(activityId)) throw repositoryError(404, 'ACTIVITY_NOT_FOUND', 'Activity not found.');
    const previous = Array.from(this.activityAgendaItems.values()).filter(item => item.activity_id === activityId);
    for (const item of previous) this.activityAgendaItems.delete(item.activity_agenda_item_id);
    const now = new Date().toISOString();
    const saved = (items || []).map((item, index) => ({
      activity_agenda_item_id: `activity_agenda_${stableHash(`${activityId}|${index + 1}|${item.title}`)}`,
      activity_id: activityId,
      position: index + 1,
      time_range: String(item.time_range || ''),
      title: String(item.title || '').trim(),
      description: String(item.description || ''),
      updated_at: now,
      updated_by: actor || 'ADMIN',
    })).filter(item => item.title);
    for (const item of saved) this.activityAgendaItems.set(item.activity_agenda_item_id, item);
    this.auditEvents.set(`audit_${this.auditEvents.size + 1}`, auditEvent(
      'ACTIVITY_AGENDA_REPLACED', 'Activity', activityId, actor, previous, saved, 'Activity agenda replaced.',
    ));
    return saved;
  }

  async listLibrary() {
    return {
      folders: Array.from(this.libraryFolders.values()).sort((a, b) => a.position - b.position || a.name.localeCompare(b.name)),
      resources: Array.from(this.libraryResources.values()).sort((a, b) => a.title.localeCompare(b.title)),
    };
  }

  async createLibraryFolder(payload, { actor } = {}) {
    const name = String(payload.name || '').trim();
    if (!name) throw repositoryError(400, 'INVALID_LIBRARY_FOLDER', 'Folder name is required.');
    if (payload.parent_folder_id && !this.libraryFolders.has(payload.parent_folder_id)) {
      throw repositoryError(404, 'PARENT_FOLDER_NOT_FOUND', 'Parent folder not found.');
    }
    const duplicate = Array.from(this.libraryFolders.values()).find(item =>
      (item.parent_folder_id || '') === (payload.parent_folder_id || '') && item.name === name
    );
    if (duplicate) throw repositoryError(409, 'LIBRARY_FOLDER_EXISTS', 'Folder already exists.');
    const now = new Date().toISOString();
    const folder = {
      library_folder_id: payload.library_folder_id || `folder_${stableHash(`${payload.parent_folder_id || 'root'}|${name}`)}`,
      parent_folder_id: payload.parent_folder_id || null,
      name,
      description: String(payload.description || ''),
      position: Number(payload.position) || 0,
      visible: payload.visible !== false,
      created_at: now,
      created_by: actor || 'ADMIN',
      updated_at: now,
      updated_by: actor || 'ADMIN',
    };
    this.libraryFolders.set(folder.library_folder_id, folder);
    this.auditEvents.set(`audit_${this.auditEvents.size + 1}`, auditEvent(
      'LIBRARY_FOLDER_CREATED', 'LibraryFolder', folder.library_folder_id, actor, null, folder, 'Library folder created.',
    ));
    return folder;
  }

  async saveLibraryResource(payload, { actor } = {}) {
    const title = String(payload.title || '').trim();
    if (!title) throw repositoryError(400, 'INVALID_LIBRARY_RESOURCE', 'Resource title is required.');
    if (payload.library_folder_id && !this.libraryFolders.has(payload.library_folder_id)) {
      throw repositoryError(404, 'LIBRARY_FOLDER_NOT_FOUND', 'Library folder not found.');
    }
    const now = new Date().toISOString();
    const resourceId = payload.library_resource_id || `resource_${stableHash(`${title}|${now}`)}`;
    const previous = this.libraryResources.get(resourceId) || null;
    const resource = {
      library_resource_id: resourceId,
      library_folder_id: payload.library_folder_id ?? previous?.library_folder_id ?? null,
      title,
      description: String(payload.description ?? previous?.description ?? ''),
      resource_type: String(payload.resource_type ?? previous?.resource_type ?? ''),
      original_name: String(payload.original_name ?? previous?.original_name ?? ''),
      storage_reference: String(payload.storage_reference ?? previous?.storage_reference ?? ''),
      public_url: String(payload.public_url ?? previous?.public_url ?? ''),
      version_label: String(payload.version_label ?? previous?.version_label ?? ''),
      status: String(payload.status || previous?.status || 'ACTIVE'),
      visible: payload.visible ?? previous?.visible ?? true,
      created_at: previous?.created_at || now,
      created_by: previous?.created_by || actor || 'ADMIN',
      updated_at: now,
      updated_by: actor || 'ADMIN',
    };
    this.libraryResources.set(resourceId, resource);
    this.auditEvents.set(`audit_${this.auditEvents.size + 1}`, auditEvent(
      previous ? 'LIBRARY_RESOURCE_UPDATED' : 'LIBRARY_RESOURCE_CREATED',
      'LibraryResource', resourceId, actor, previous, resource, 'Library resource saved.',
    ));
    return resource;
  }

  async associateActivityResource(activityId, resourceId, payload = {}, { actor } = {}) {
    if (!this.activities.has(activityId)) throw repositoryError(404, 'ACTIVITY_NOT_FOUND', 'Activity not found.');
    if (!this.libraryResources.has(resourceId)) throw repositoryError(404, 'LIBRARY_RESOURCE_NOT_FOUND', 'Library resource not found.');
    const linkId = `activity_resource_${stableHash(`${activityId}|${resourceId}`)}`;
    const link = {
      activity_resource_id: linkId,
      activity_id: activityId,
      library_resource_id: resourceId,
      position: Number(payload.position) || 0,
      visible: payload.visible !== false,
      associated_at: new Date().toISOString(),
      associated_by: actor || 'ADMIN',
    };
    this.activityResources.set(linkId, link);
    this.auditEvents.set(`audit_${this.auditEvents.size + 1}`, auditEvent(
      'ACTIVITY_RESOURCE_ASSOCIATED', 'ActivityResource', linkId, actor, null, link, 'Library resource associated with activity.',
    ));
    return link;
  }

  async savePerson(payload, { actor } = {}) {
    const firstName = String(payload.first_name || '').trim();
    const lastNames = String(payload.last_names || '').trim();
    if (!firstName || !lastNames) throw repositoryError(400, 'INVALID_PERSON', 'First name and last names are required.');
    const now = new Date().toISOString();
    const personId = payload.person_id || `person_${stableHash(`${payload.identification_number || ''}|${payload.email || ''}|${firstName}|${lastNames}|${now}`)}`;
    const previous = this.people.get(personId) || null;
    const person = {
      person_id: personId,
      first_name: firstName,
      last_names: lastNames,
      identification_number: String(payload.identification_number ?? previous?.identification_number ?? ''),
      email: String(payload.email ?? previous?.email ?? '').trim().toLowerCase(),
      phone: String(payload.phone ?? previous?.phone ?? ''),
      province: String(payload.province ?? previous?.province ?? ''),
      municipality: String(payload.municipality ?? previous?.municipality ?? ''),
      institution: String(payload.institution ?? previous?.institution ?? ''),
      active: payload.active ?? previous?.active ?? true,
      created_at: previous?.created_at || now,
      created_by: previous?.created_by || actor || 'ADMIN',
      updated_at: now,
      updated_by: actor || 'ADMIN',
    };
    this.people.set(personId, person);
    this.auditEvents.set(`audit_${this.auditEvents.size + 1}`, auditEvent(
      previous ? 'PERSON_UPDATED' : 'PERSON_CREATED', 'Person', personId, actor, previous, person, 'Person saved.',
    ));
    return person;
  }

  async listPeople() {
    return Array.from(this.people.values()).sort((a, b) =>
      a.last_names.localeCompare(b.last_names) || a.first_name.localeCompare(b.first_name)
    );
  }

  async linkPersonSource(personId, payload, { actor } = {}) {
    if (!this.people.has(personId)) throw repositoryError(404, 'PERSON_NOT_FOUND', 'Person not found.');
    const sourceType = String(payload.source_type || '').trim().toUpperCase();
    const sourceId = String(payload.source_id || '').trim();
    if (!sourceType || !sourceId) throw repositoryError(400, 'INVALID_PERSON_SOURCE', 'Source type and source id are required.');
    const existing = Array.from(this.personSourceLinks.values()).find(item =>
      item.source_type === sourceType && item.source_id === sourceId
    );
    if (existing && existing.person_id !== personId) {
      throw repositoryError(409, 'PERSON_SOURCE_ALREADY_LINKED', 'Source is linked to another person.');
    }
    if (existing) return existing;
    const link = {
      person_source_link_id: `person_source_${stableHash(`${sourceType}|${sourceId}`)}`,
      person_id: personId,
      source_type: sourceType,
      source_id: sourceId,
      linked_at: new Date().toISOString(),
      linked_by: actor || 'ADMIN',
    };
    this.personSourceLinks.set(link.person_source_link_id, link);
    return link;
  }

  async saveActivityEnrollment(payload, { actor } = {}) {
    if (!this.activities.has(payload.activity_id)) throw repositoryError(404, 'ACTIVITY_NOT_FOUND', 'Activity not found.');
    if (!this.people.has(payload.person_id)) throw repositoryError(404, 'PERSON_NOT_FOUND', 'Person not found.');
    const existing = Array.from(this.activityEnrollments.values()).find(item =>
      item.activity_id === payload.activity_id && item.person_id === payload.person_id
    );
    const now = new Date().toISOString();
    const enrollmentId = existing?.activity_enrollment_id || payload.activity_enrollment_id ||
      `enrollment_${stableHash(`${payload.activity_id}|${payload.person_id}`)}`;
    const enrollment = {
      activity_enrollment_id: enrollmentId,
      activity_id: payload.activity_id,
      person_id: payload.person_id,
      participant_type: String(payload.participant_type || existing?.participant_type || 'STUDENT'),
      modality: String(payload.modality ?? existing?.modality ?? ''),
      status: String(payload.status || existing?.status || 'ENROLLED'),
      note: String(payload.note ?? existing?.note ?? ''),
      enrolled_at: existing?.enrolled_at || now,
      enrolled_by: existing?.enrolled_by || actor || 'ADMIN',
      updated_at: now,
      updated_by: actor || 'ADMIN',
    };
    this.activityEnrollments.set(enrollmentId, enrollment);
    this.auditEvents.set(`audit_${this.auditEvents.size + 1}`, auditEvent(
      existing ? 'ACTIVITY_ENROLLMENT_UPDATED' : 'ACTIVITY_ENROLLMENT_CREATED',
      'ActivityEnrollment', enrollmentId, actor, existing, enrollment, 'Activity enrollment saved.',
    ));
    return enrollment;
  }

  async listActivityEnrollments(activityId = '') {
    return Array.from(this.activityEnrollments.values())
      .filter(item => !activityId || item.activity_id === activityId)
      .map(enrollment => ({
        ...enrollment,
        person: this.people.get(enrollment.person_id) || null,
        grades: Array.from(this.academicGrades.values()).filter(item => item.activity_enrollment_id === enrollment.activity_enrollment_id),
        completion_result: Array.from(this.academicCompletionResults.values())
          .find(item => item.activity_enrollment_id === enrollment.activity_enrollment_id) || null,
      }));
  }

  async saveAcademicAssessment(payload, { actor } = {}) {
    if (!this.activities.has(payload.activity_id)) throw repositoryError(404, 'ACTIVITY_NOT_FOUND', 'Activity not found.');
    const title = String(payload.title || '').trim();
    if (!title) throw repositoryError(400, 'INVALID_ASSESSMENT', 'Assessment title is required.');
    const maximumScore = payload.maximum_score === null || payload.maximum_score === undefined ? null : Number(payload.maximum_score);
    const weightPercent = payload.weight_percent === null || payload.weight_percent === undefined ? null : Number(payload.weight_percent);
    if (maximumScore !== null && (!Number.isFinite(maximumScore) || maximumScore <= 0)) {
      throw repositoryError(400, 'INVALID_MAXIMUM_SCORE', 'Maximum score must be greater than zero.');
    }
    if (weightPercent !== null && (!Number.isFinite(weightPercent) || weightPercent < 0 || weightPercent > 100)) {
      throw repositoryError(400, 'INVALID_WEIGHT', 'Weight must be between zero and 100.');
    }
    const now = new Date().toISOString();
    const assessmentId = payload.academic_assessment_id || `assessment_${stableHash(`${payload.activity_id}|${title}|${now}`)}`;
    const previous = this.academicAssessments.get(assessmentId) || null;
    const assessment = {
      academic_assessment_id: assessmentId,
      activity_id: payload.activity_id,
      title,
      description: String(payload.description ?? previous?.description ?? ''),
      maximum_score: maximumScore,
      weight_percent: weightPercent,
      required: payload.required ?? previous?.required ?? true,
      position: Number(payload.position) || previous?.position || 0,
      status: String(payload.status || previous?.status || 'ACTIVE'),
      created_at: previous?.created_at || now,
      created_by: previous?.created_by || actor || 'ADMIN',
      updated_at: now,
      updated_by: actor || 'ADMIN',
    };
    this.academicAssessments.set(assessmentId, assessment);
    return assessment;
  }

  async listAcademicAssessments(activityId) {
    return Array.from(this.academicAssessments.values())
      .filter(item => !activityId || item.activity_id === activityId)
      .sort((a, b) => a.position - b.position || a.title.localeCompare(b.title));
  }

  async saveAcademicGrade(enrollmentId, assessmentId, payload, { actor } = {}) {
    const enrollment = this.activityEnrollments.get(enrollmentId);
    const assessment = this.academicAssessments.get(assessmentId);
    if (!enrollment) throw repositoryError(404, 'ENROLLMENT_NOT_FOUND', 'Enrollment not found.');
    if (!assessment) throw repositoryError(404, 'ASSESSMENT_NOT_FOUND', 'Assessment not found.');
    if (enrollment.activity_id !== assessment.activity_id) {
      throw repositoryError(409, 'ASSESSMENT_ACTIVITY_MISMATCH', 'Assessment does not belong to the enrollment activity.');
    }
    const score = payload.score === null || payload.score === undefined ? null : Number(payload.score);
    if (score !== null && (!Number.isFinite(score) || score < 0 || (assessment.maximum_score !== null && score > assessment.maximum_score))) {
      throw repositoryError(400, 'INVALID_GRADE_SCORE', 'Score is outside the assessment range.');
    }
    const previous = Array.from(this.academicGrades.values()).find(item =>
      item.activity_enrollment_id === enrollmentId && item.academic_assessment_id === assessmentId
    ) || null;
    const now = new Date().toISOString();
    const grade = {
      academic_grade_id: previous?.academic_grade_id || `grade_${stableHash(`${enrollmentId}|${assessmentId}`)}`,
      activity_enrollment_id: enrollmentId,
      academic_assessment_id: assessmentId,
      score,
      status: String(payload.status || (score === null ? 'PENDING' : 'GRADED')),
      feedback: String(payload.feedback || ''),
      graded_at: score === null ? null : now,
      graded_by: score === null ? '' : actor || 'ADMIN',
      updated_at: now,
      updated_by: actor || 'ADMIN',
    };
    this.academicGrades.set(grade.academic_grade_id, grade);
    this.auditEvents.set(`audit_${this.auditEvents.size + 1}`, auditEvent(
      previous ? 'ACADEMIC_GRADE_UPDATED' : 'ACADEMIC_GRADE_CREATED',
      'AcademicGrade', grade.academic_grade_id, actor, previous, grade, 'Academic grade saved.',
    ));
    return grade;
  }

  async saveAcademicCompletionResult(enrollmentId, payload, { actor } = {}) {
    if (!this.activityEnrollments.has(enrollmentId)) throw repositoryError(404, 'ENROLLMENT_NOT_FOUND', 'Enrollment not found.');
    const allowed = new Set(['PENDING', 'APPROVED', 'NOT_APPROVED']);
    if (!allowed.has(payload.result_status)) throw repositoryError(400, 'INVALID_ACADEMIC_RESULT', 'Invalid academic result.');
    const finalScore = payload.final_score === null || payload.final_score === undefined ? null : Number(payload.final_score);
    if (finalScore !== null && (!Number.isFinite(finalScore) || finalScore < 0)) {
      throw repositoryError(400, 'INVALID_FINAL_SCORE', 'Final score must be a non-negative number.');
    }
    const previous = Array.from(this.academicCompletionResults.values())
      .find(item => item.activity_enrollment_id === enrollmentId) || null;
    const now = new Date().toISOString();
    const result = {
      academic_completion_result_id: previous?.academic_completion_result_id || `completion_${stableHash(enrollmentId)}`,
      activity_enrollment_id: enrollmentId,
      final_score: finalScore,
      result_status: payload.result_status,
      decision_note: String(payload.decision_note || ''),
      decided_at: payload.result_status === 'PENDING' ? null : now,
      decided_by: payload.result_status === 'PENDING' ? '' : actor || 'ADMIN',
      updated_at: now,
      updated_by: actor || 'ADMIN',
    };
    this.academicCompletionResults.set(result.academic_completion_result_id, result);
    this.auditEvents.set(`audit_${this.auditEvents.size + 1}`, auditEvent(
      'ACADEMIC_COMPLETION_DECIDED', 'AcademicCompletionResult', result.academic_completion_result_id,
      actor, previous, result, result.decision_note,
    ));
    return result;
  }

  async ensureBootstrapAdminUser({ username, password, role }) {
    const normalizedUsername = String(username || '').trim().toLowerCase();
    if (this.adminUsers.has(normalizedUsername)) return;
    const user = {
      admin_user_id: `admin_${normalizedUsername}`,
      username: normalizedUsername,
      password_hash: `plain:${password}`,
      role: role || 'ADMIN',
      active: true,
    };
    this.adminUsers.set(user.username, user);
  }

  async findAdminUserByUsername(username) {
    return this.adminUsers.get(String(username || '').toLowerCase()) || null;
  }

  async listAdminUsers() {
    return Array.from(this.adminUsers.values())
      .sort((a, b) => a.username.localeCompare(b.username))
      .map(sanitizeAdminUser);
  }

  async createAdminUser({ username, password, role, actor, reason }) {
    validateAdminRole(role);
    const normalizedUsername = String(username || '').trim().toLowerCase();
    if (!normalizedUsername || !password) {
      const error = new Error('Username and password are required.');
      error.statusCode = 400;
      error.code = 'INVALID_ADMIN_USER';
      throw error;
    }
    if (this.adminUsers.has(normalizedUsername)) {
      const error = new Error('Admin username already exists.');
      error.statusCode = 409;
      error.code = 'ADMIN_USER_EXISTS';
      throw error;
    }
    const now = new Date().toISOString();
    const user = {
      admin_user_id: `admin_${normalizedUsername}`,
      username: normalizedUsername,
      password_hash: `plain:${password}`,
      role,
      active: true,
      created_at: now,
      updated_at: now,
    };
    this.adminUsers.set(user.username, user);
    this.auditEvents.set(
      `audit_${this.auditEvents.size + 1}`,
      auditEvent('ADMIN_USER_CREATED', 'AdminUser', user.admin_user_id, actor, null, sanitizeAdminUser(user), reason),
    );
    return sanitizeAdminUser(user);
  }

  async updateAdminUser(username, { password, role, active, actor, reason }) {
    if (role !== undefined) validateAdminRole(role);
    const normalizedUsername = String(username || '').trim().toLowerCase();
    const current = this.adminUsers.get(normalizedUsername);
    if (!current) {
      const error = new Error('Admin user not found.');
      error.statusCode = 404;
      error.code = 'NOT_FOUND';
      throw error;
    }
    const updated = {
      ...current,
      role: role === undefined ? current.role : role,
      active: active === undefined ? current.active : !!active,
      password_hash: password ? `plain:${password}` : current.password_hash,
      updated_at: new Date().toISOString(),
    };
    this.adminUsers.set(normalizedUsername, updated);
    this.auditEvents.set(
      `audit_${this.auditEvents.size + 1}`,
      auditEvent('ADMIN_USER_UPDATED', 'AdminUser', updated.admin_user_id, actor, sanitizeAdminUser(current), sanitizeAdminUser(updated), reason),
    );
    return sanitizeAdminUser(updated);
  }

  async createAdminSession(adminUserId, tokenHash, expiresAt) {
    const session = {
      admin_session_id: `sess_${this.adminSessions.size + 1}`,
      admin_user_id: adminUserId,
      session_token_hash: tokenHash,
      expires_at: expiresAt,
      revoked_at: null,
    };
    this.adminSessions.set(tokenHash, session);
    this.auditEvents.set(
      `audit_${this.auditEvents.size + 1}`,
      auditEvent('ADMIN_LOGIN', 'AdminSession', session.admin_session_id, adminUserId, null, { admin_user_id: adminUserId }, ''),
    );
    return session;
  }

  async findAdminSessionByTokenHash(tokenHash) {
    const session = this.adminSessions.get(tokenHash);
    if (!session) return null;
    const user = Array.from(this.adminUsers.values()).find(item => item.admin_user_id === session.admin_user_id);
    return {
      ...session,
      username: user?.username || '',
      role: user?.role || '',
      active: !!user?.active,
    };
  }

  async revokeAdminSession(tokenHash, actor) {
    const session = this.adminSessions.get(tokenHash);
    if (!session || session.revoked_at) return null;
    session.revoked_at = new Date().toISOString();
    this.adminSessions.set(tokenHash, session);
    this.auditEvents.set(
      `audit_${this.auditEvents.size + 1}`,
      auditEvent('ADMIN_LOGOUT', 'AdminSession', session.admin_session_id, actor || session.admin_user_id, null, { revoked_at: session.revoked_at }, ''),
    );
    return session;
  }

  async listAdminSubmissions() {
    return Array.from(this.submissions.values())
      .sort((a, b) => String(b.received_at).localeCompare(String(a.received_at)))
      .map(submission => {
        const candidate = this.candidates.get(submission.candidate_id) || {};
        const issues = Array.from(this.issues.values())
          .filter(issue => issue.submission_id === submission.submission_id);
        const documents = Array.from(this.documents.values())
          .filter(document => document.candidate_id === submission.candidate_id);
        const eligibility = latestEligibility(
          Array.from(this.eligibilityAssessments.values())
            .filter(item => item.submission_id === submission.submission_id)
        );
        const evaluationResult = latestEvaluationResult(
          Array.from(this.evaluationResults.values())
            .filter(item => item.submission_id === submission.submission_id)
        );
        const documentStatuses = Array.from(new Set(documents.map(document => document.status))).sort();
        const openIssueCount = issues.filter(issue =>
          ['OPEN', 'NEEDS_SOURCE_REVIEW'].includes(issue.review_status || 'OPEN')
        ).length;

        return {
          submission_id: submission.submission_id,
          candidate_id: submission.candidate_id,
          full_name: [
            candidate.first_name,
            candidate.second_name,
            candidate.first_surname,
            candidate.second_surname,
          ].filter(Boolean).join(' '),
          email: candidate.email || '',
          province: candidate.province || '',
          source_channel: submission.source_channel,
          source_reference: submission.source_reference,
          received_at: submission.received_at,
          normalization_status: submission.normalization_status,
          eligibility_status: eligibility?.status || '',
          evaluation_status: evaluationResult?.status || 'NOT_STARTED',
          total_score: evaluationResult?.total_score ?? null,
          evaluation_validation_status: evaluationResult?.validation_status || 'PENDING_TECHNICAL_VALIDATION',
          document_statuses: documentStatuses.join(','),
          open_issue_count: openIssueCount,
          issue_count: issues.length,
          document_count: documents.length,
        };
      });
  }

  async listReviewSummaries() {
    return Array.from(this.submissions.values())
      .sort((a, b) => String(b.received_at).localeCompare(String(a.received_at)))
      .map(submission => {
        const candidate = this.candidates.get(submission.candidate_id) || {};
        const documents = Array.from(this.documents.values())
          .filter(document => document.candidate_id === submission.candidate_id);
        const issues = Array.from(this.issues.values())
          .filter(issue => issue.submission_id === submission.submission_id);
        const eligibility = latestEligibility(
          Array.from(this.eligibilityAssessments.values())
            .filter(item => item.submission_id === submission.submission_id)
        );
        const evaluationResult = latestEvaluationResult(
          Array.from(this.evaluationResults.values())
            .filter(item => item.submission_id === submission.submission_id)
        );
        return {
          submission_id: submission.submission_id,
          candidate_id: submission.candidate_id,
          full_name: [
            candidate.first_name,
            candidate.second_name,
            candidate.first_surname,
            candidate.second_surname,
          ].filter(Boolean).join(' '),
          email: candidate.email || '',
          province: candidate.province || '',
          source_channel: submission.source_channel,
          received_at: submission.received_at,
          normalization_status: submission.normalization_status,
          eligibility_status: eligibility?.status || 'SIN_EVALUAR',
          evaluation_result_id: evaluationResult?.evaluation_result_id || '',
          evaluation_status: evaluationResult?.status || 'NOT_STARTED',
          completed_criteria: evaluationResult?.completed_criteria || 0,
          total_criteria: evaluationResult?.total_criteria || 0,
          total_score: evaluationResult?.total_score ?? null,
          evaluation_validation_status: evaluationResult?.validation_status || 'PENDING_TECHNICAL_VALIDATION',
          evaluation_validation_note: evaluationResult?.validation_note || '',
          evaluation_validated_at: evaluationResult?.validated_at || '',
          evaluation_validated_by: evaluationResult?.validated_by || '',
          document_count: documents.length,
          documents_validated: documents.filter(document => document.status === 'VALIDATED').length,
          documents_needs_review: documents.filter(document => document.status === 'NEEDS_REVIEW').length,
          documents_rejected: documents.filter(document => document.status === 'REJECTED').length,
          open_issue_count: issues.filter(issue =>
            ['OPEN', 'NEEDS_SOURCE_REVIEW'].includes(issue.review_status || 'OPEN')
          ).length,
        };
      });
  }

  async listDocumentReviewRows() {
    return Array.from(this.submissions.values())
      .sort((a, b) => String(b.received_at).localeCompare(String(a.received_at)))
      .map(submission => {
        const candidate = this.candidates.get(submission.candidate_id) || {};
        const documents = Array.from(this.documents.values())
          .filter(document => document.candidate_id === submission.candidate_id);
        const eligibility = latestEligibility(
          Array.from(this.eligibilityAssessments.values())
            .filter(item => item.submission_id === submission.submission_id)
        );
        const cartaAval = latestDocument(documents, 'CARTA_AVAL');
        const curriculum = latestDocument(documents, 'CURRICULUM_VITAE');

        return {
          submission_id: submission.submission_id,
          candidate_id: submission.candidate_id,
          full_name: [
            candidate.first_name,
            candidate.second_name,
            candidate.first_surname,
            candidate.second_surname,
          ].filter(Boolean).join(' '),
          email: candidate.email || '',
          province: candidate.province || '',
          source_channel: submission.source_channel,
          received_at: submission.received_at,
          eligibility_status: eligibility?.status || 'SIN_EVALUAR',
          document_count: documents.length,
          carta_aval_id: cartaAval?.document_id || '',
          carta_aval_status: cartaAval?.status || 'MISSING',
          carta_aval_name: cartaAval?.original_name || '',
          carta_aval_reference: cartaAval?.storage_reference || '',
          curriculum_id: curriculum?.document_id || '',
          curriculum_status: curriculum?.status || 'MISSING',
          curriculum_name: curriculum?.original_name || '',
          curriculum_reference: curriculum?.storage_reference || '',
        };
      });
  }

  async listEvaluationMatrixRows() {
    return Array.from(this.submissions.values())
      .sort((a, b) => String(b.received_at).localeCompare(String(a.received_at)))
      .map(submission => {
        const candidate = this.candidates.get(submission.candidate_id) || {};
        const eligibility = latestEligibility(
          Array.from(this.eligibilityAssessments.values())
            .filter(item => item.submission_id === submission.submission_id)
        );
        const evaluationResult = latestEvaluationResult(
          Array.from(this.evaluationResults.values())
            .filter(item => item.submission_id === submission.submission_id)
        );
        const criteria = Array.from(this.criterionEvaluations.values())
          .filter(item => item.submission_id === submission.submission_id)
          .sort((a, b) => a.criterion_id.localeCompare(b.criterion_id));
        const responses = new Map(Array.from(this.responses.values())
          .filter(response => response.submission_id === submission.submission_id)
          .map(response => [response.field_code, Array.isArray(response.value) ? response.value.join('; ') : String(response.value ?? '')]));

        return {
          submission_id: submission.submission_id,
          candidate_id: submission.candidate_id,
          full_name: [
            candidate.first_name,
            candidate.second_name,
            candidate.first_surname,
            candidate.second_surname,
          ].filter(Boolean).join(' '),
          email: candidate.email || '',
          province: candidate.province || '',
          region: responses.get('FDF-08') || '',
          municipality: responses.get('FDF-10') || '',
          institution: responses.get('FDF-12') || '',
          institution_type: responses.get('FDF-13') || '',
          gender: responses.get('FDF-35') || '',
          age_range: responses.get('FDF-36') || '',
          source_channel: submission.source_channel,
          received_at: submission.received_at,
          eligibility_status: eligibility?.status || 'SIN_EVALUAR',
          evaluation_result_id: evaluationResult?.evaluation_result_id || '',
          evaluation_status: evaluationResult?.status || 'NOT_STARTED',
          completed_criteria: evaluationResult?.completed_criteria || 0,
          total_criteria: evaluationResult?.total_criteria || 0,
          total_score: evaluationResult?.total_score ?? null,
          evaluation_validation_status: evaluationResult?.validation_status || 'PENDING_TECHNICAL_VALIDATION',
          evaluation_validation_note: evaluationResult?.validation_note || '',
          evaluation_validated_at: evaluationResult?.validated_at || '',
          evaluation_validated_by: evaluationResult?.validated_by || '',
          criteria,
        };
      });
  }

  async listNormalizationIssueRows() {
    return Array.from(this.issues.values())
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))
      .map(issue => {
        const submission = this.submissions.get(issue.submission_id) || {};
        const candidate = this.candidates.get(issue.candidate_id) || {};
        return {
          normalization_issue_id: issue.normalization_issue_id,
          submission_id: issue.submission_id,
          candidate_id: issue.candidate_id,
          full_name: [
            candidate.first_name,
            candidate.second_name,
            candidate.first_surname,
            candidate.second_surname,
          ].filter(Boolean).join(' '),
          email: candidate.email || '',
          province: candidate.province || '',
          source_channel: submission.source_channel || '',
          source_reference: submission.source_reference || '',
          field_code: issue.field_code || '',
          code: issue.code,
          severity: issue.severity,
          message: issue.message,
          created_at: issue.created_at,
          review_status: issue.review_status || 'OPEN',
          review_note: issue.review_note || '',
          reviewed_at: issue.reviewed_at || '',
          reviewed_by: issue.reviewed_by || '',
        };
      });
  }

  async getAdminSubmissionDetail(submissionId) {
    const submission = this.submissions.get(submissionId);
    if (!submission) return null;

    const candidate = this.candidates.get(submission.candidate_id) || {};
    const responses = Array.from(this.responses.values())
      .filter(response => response.submission_id === submissionId)
      .sort((a, b) => a.field_code.localeCompare(b.field_code));
    const documents = Array.from(this.documents.values())
      .filter(document => document.candidate_id === submission.candidate_id);
    const issues = Array.from(this.issues.values())
      .filter(issue => issue.submission_id === submissionId);
    const eligibility = latestEligibility(
      Array.from(this.eligibilityAssessments.values())
        .filter(item => item.submission_id === submissionId)
    );
    const criterionEvaluations = Array.from(this.criterionEvaluations.values())
      .filter(item => item.submission_id === submissionId)
      .sort((a, b) => a.criterion_id.localeCompare(b.criterion_id));
    const evaluationResult = latestEvaluationResult(
      Array.from(this.evaluationResults.values())
        .filter(item => item.submission_id === submissionId)
    );
    const entityIds = new Set([
      submissionId,
      ...documents.map(document => document.document_id),
      ...issues.map(issue => issue.normalization_issue_id),
      ...(eligibility ? [eligibility.eligibility_assessment_id] : []),
      ...criterionEvaluations.map(item => item.criterion_evaluation_id),
      ...(evaluationResult ? [evaluationResult.evaluation_result_id] : []),
    ]);
    const auditEvents = Array.from(this.auditEvents.values())
      .filter(event => entityIds.has(event.entity_id))
      .sort((a, b) => String(b.occurred_at).localeCompare(String(a.occurred_at)));

    return {
      submission,
      candidate,
      responses,
      documents,
      issues,
      eligibility_assessment: eligibility || null,
      criterion_evaluations: criterionEvaluations,
      evaluation_result: evaluationResult || null,
      audit_events: auditEvents,
    };
  }

  async ensureDefaultWorkshops(workshops, defaultMaterials, actor) {
    if (this.workshops.size > 0) return;
    const now = new Date().toISOString();
    for (const workshop of workshops) {
      this.workshops.set(workshop.workshop_id, {
        workshop_id: workshop.workshop_id,
        title: workshop.title,
        region: workshop.region,
        venue: workshop.venue,
        room: workshop.room,
        starts_at: workshop.starts_at,
        ends_at: workshop.ends_at,
        timezone: workshop.timezone,
        modality: workshop.modality,
        meet_url: workshop.meet_url,
        general_info: workshop.general_info,
        updated_at: now,
        updated_by: actor || 'SYSTEM_BOOTSTRAP',
      });
      for (const [index, item] of (workshop.agenda || []).entries()) {
        const agendaItem = {
          agenda_item_id: `agenda_${workshop.workshop_id}_${index + 1}`,
          workshop_id: workshop.workshop_id,
          position: index + 1,
          time_range: item.time_range,
          title: item.title,
          description: item.description || '',
          updated_at: now,
          updated_by: actor || 'SYSTEM_BOOTSTRAP',
        };
        this.workshopAgendaItems.set(agendaItem.agenda_item_id, agendaItem);
      }
      for (const [index, material] of (defaultMaterials || []).entries()) {
        const item = {
          material_id: `material_${workshop.workshop_id}_${index + 1}`,
          workshop_id: workshop.workshop_id,
          title: material.title,
          description: material.description || '',
          material_type: material.material_type || '',
          url: material.url || '',
          visible: material.visible !== false,
          position: material.position || index + 1,
          updated_at: now,
          updated_by: actor || 'SYSTEM_BOOTSTRAP',
        };
        this.workshopMaterials.set(item.material_id, item);
      }
    }
    this.auditEvents.set(
      `audit_${this.auditEvents.size + 1}`,
      auditEvent('WORKSHOPS_BOOTSTRAPPED', 'Workshop', 'workshops', actor || 'SYSTEM_BOOTSTRAP', null, { count: workshops.length }, 'Initial workshop baseline created.'),
    );
  }

  async listWorkshops() {
    return Array.from(this.workshops.values())
      .sort((a, b) => String(a.starts_at || '').localeCompare(String(b.starts_at || '')) || a.workshop_id.localeCompare(b.workshop_id))
      .map(workshop => ({
        ...workshop,
        agenda: Array.from(this.workshopAgendaItems.values())
          .filter(item => item.workshop_id === workshop.workshop_id)
          .sort((a, b) => a.position - b.position),
        materials: Array.from(this.workshopMaterials.values())
          .filter(item => item.workshop_id === workshop.workshop_id)
          .sort((a, b) => a.position - b.position || a.title.localeCompare(b.title)),
      }));
  }

  async updateWorkshop(workshopId, payload, { actor, reason } = {}) {
    const current = this.workshops.get(workshopId);
    if (!current) {
      const error = new Error('Workshop not found.');
      error.statusCode = 404;
      error.code = 'NOT_FOUND';
      throw error;
    }
    const updated = {
      ...current,
      ...payload,
      workshop_id: workshopId,
      updated_at: new Date().toISOString(),
      updated_by: actor || 'ADMIN_UI',
    };
    this.workshops.set(workshopId, updated);
    this.auditEvents.set(
      `audit_${this.auditEvents.size + 1}`,
      auditEvent('WORKSHOP_UPDATED', 'Workshop', workshopId, actor, current, updated, reason),
    );
    return updated;
  }

  async replaceWorkshopAgenda(workshopId, items, { actor, reason } = {}) {
    if (!this.workshops.has(workshopId)) {
      const error = new Error('Workshop not found.');
      error.statusCode = 404;
      error.code = 'NOT_FOUND';
      throw error;
    }
    const previous = Array.from(this.workshopAgendaItems.values()).filter(item => item.workshop_id === workshopId);
    for (const item of previous) this.workshopAgendaItems.delete(item.agenda_item_id);
    const now = new Date().toISOString();
    const saved = items.map((item, index) => ({
      agenda_item_id: item.agenda_item_id || `agenda_${workshopId}_${index + 1}_${Date.now()}`,
      workshop_id: workshopId,
      position: index + 1,
      time_range: item.time_range,
      title: item.title,
      description: item.description || '',
      updated_at: now,
      updated_by: actor || 'ADMIN_UI',
    }));
    for (const item of saved) this.workshopAgendaItems.set(item.agenda_item_id, item);
    this.auditEvents.set(
      `audit_${this.auditEvents.size + 1}`,
      auditEvent('WORKSHOP_AGENDA_UPDATED', 'Workshop', workshopId, actor, previous, saved, reason),
    );
    return saved;
  }

  async upsertWorkshopMaterial(workshopId, payload, { actor, reason } = {}) {
    if (!this.workshops.has(workshopId)) {
      const error = new Error('Workshop not found.');
      error.statusCode = 404;
      error.code = 'NOT_FOUND';
      throw error;
    }
    const materialId = payload.material_id || `material_${workshopId}_${Date.now()}`;
    const previous = this.workshopMaterials.get(materialId) || null;
    const saved = {
      ...previous,
      ...payload,
      material_id: materialId,
      workshop_id: workshopId,
      updated_at: new Date().toISOString(),
      updated_by: actor || 'ADMIN_UI',
    };
    this.workshopMaterials.set(materialId, saved);
    this.auditEvents.set(
      `audit_${this.auditEvents.size + 1}`,
      auditEvent('WORKSHOP_MATERIAL_SAVED', 'WorkshopMaterial', materialId, actor, previous, saved, reason),
    );
    return saved;
  }

  async deleteWorkshopMaterial(materialId, { actor, reason } = {}) {
    const previous = this.workshopMaterials.get(materialId);
    this.workshopMaterials.delete(materialId);
    if (previous) {
      this.auditEvents.set(
        `audit_${this.auditEvents.size + 1}`,
        auditEvent('WORKSHOP_MATERIAL_DELETED', 'WorkshopMaterial', materialId, actor, previous, null, reason),
      );
    }
  }

  async saveWorkshopRegistration(normalized, { actor, reason } = {}) {
    const now = new Date().toISOString();
    const existing = Array.from(this.workshopRegistrations.values())
      .find(item => item.source_reference === normalized.registration.source_reference);
    const registrationId = existing?.registration_id || `wreg_${stableHash(normalized.registration.source_reference)}`;
    const previousValue = existing ? sanitizeWorkshopRegistrationAuditValue(existing) : null;
    const registration = {
      ...existing,
      ...normalized.registration,
      registration_id: registrationId,
      created_at: existing?.created_at || now,
      updated_at: now,
    };
    this.workshopRegistrations.set(registrationId, registration);

    for (const participation of Array.from(this.workshopRegistrationParticipations.values())) {
      if (participation.registration_id === registrationId) {
        this.workshopRegistrationParticipations.delete(participation.participation_id);
      }
    }
    for (const participation of normalized.participations || []) {
      const saved = {
        participation_id: `wpart_${stableHash(`${registrationId}|${participation.workshop_id}`)}`,
        registration_id: registrationId,
        workshop_id: participation.workshop_id,
        modality: participation.modality,
      };
      this.workshopRegistrationParticipations.set(saved.participation_id, saved);
    }

    this.auditEvents.set(
      `audit_${this.auditEvents.size + 1}`,
      auditEvent(
        existing ? 'WORKSHOP_REGISTRATION_REPROCESSED' : 'WORKSHOP_REGISTRATION_RECEIVED',
        'WorkshopRegistration',
        registrationId,
        actor || 'API_WORKSHOP_REGISTRATION',
        previousValue,
        {
          registration_id: registrationId,
          workshop_count: (normalized.participations || []).length,
          has_issues: (normalized.issues || []).length > 0,
        },
        reason,
      ),
    );

    return {
      status: existing ? 'REPROCESSED' : 'REGISTERED',
      registration,
      participations: await this.listWorkshopRegistrationParticipations(registrationId),
      issues: normalized.issues || [],
    };
  }

  async listWorkshopRegistrationParticipations(registrationId) {
    return Array.from(this.workshopRegistrationParticipations.values())
      .filter(item => item.registration_id === registrationId)
      .sort((a, b) => a.workshop_id.localeCompare(b.workshop_id));
  }

  async listWorkshopRegistrations() {
    return Array.from(this.workshopRegistrations.values())
      .sort((a, b) => String(b.registered_at).localeCompare(String(a.registered_at)))
      .map(registration => ({
        ...registration,
        participations: Array.from(this.workshopRegistrationParticipations.values())
          .filter(item => item.registration_id === registration.registration_id)
          .sort((a, b) => a.workshop_id.localeCompare(b.workshop_id)),
      }));
  }

  async getWorkshopRegistrationSummary() {
    return summarizeWorkshopRegistrations(await this.listWorkshopRegistrations());
  }

  async getSubmission(submissionId) {
    return this.submissions.get(submissionId) || null;
  }

  async listCriterionEvaluations(submissionId) {
    return Array.from(this.criterionEvaluations.values())
      .filter(item => item.submission_id === submissionId)
      .sort((a, b) => a.criterion_id.localeCompare(b.criterion_id));
  }

  async saveCriterionEvaluation(evaluation, result, { actor, reason } = {}) {
    const previous = this.criterionEvaluations.get(evaluation.criterion_evaluation_id);
    this.criterionEvaluations.set(evaluation.criterion_evaluation_id, evaluation);
    this.evaluationResults.set(result.evaluation_result_id, result);
    this.auditEvents.set(
      `audit_${this.auditEvents.size + 1}`,
      auditEvent(
        'CRITERION_EVALUATION_UPDATED',
        'CriterionEvaluation',
        evaluation.criterion_evaluation_id,
        actor || evaluation.evaluated_by,
        previous ? sanitizeCriterionEvaluationAuditValue(previous) : null,
        sanitizeCriterionEvaluationAuditValue(evaluation),
        reason,
      ),
    );
    this.auditEvents.set(
      `audit_${this.auditEvents.size + 1}`,
      auditEvent(
        'EVALUATION_RESULT_UPDATED',
        'EvaluationResult',
        result.evaluation_result_id,
        actor || result.calculated_by,
        null,
        sanitizeEvaluationResultAuditValue(result),
        'Operational evaluation summary refreshed.',
      ),
    );
    return { criterion_evaluation: evaluation, evaluation_result: result };
  }

  async updateEvaluationValidation(evaluationResultId, { status, note, actor, reason }) {
    const current = this.evaluationResults.get(evaluationResultId);
    if (!current) {
      const error = new Error('Evaluation result not found.');
      error.statusCode = 404;
      error.code = 'NOT_FOUND';
      throw error;
    }
    const updated = {
      ...current,
      validation_status: status,
      validation_note: String(note || ''),
      validated_at: new Date().toISOString(),
      validated_by: actor || 'ADMIN_UI',
    };
    this.evaluationResults.set(evaluationResultId, updated);
    this.auditEvents.set(
      `audit_${this.auditEvents.size + 1}`,
      auditEvent(
        'EVALUATION_TECHNICAL_VALIDATION_UPDATED',
        'EvaluationResult',
        updated.evaluation_result_id,
        actor || updated.validated_by,
        sanitizeEvaluationResultAuditValue(current),
        sanitizeEvaluationResultAuditValue(updated),
        reason,
      ),
    );
    return updated;
  }

  async listProposalEntries() {
    return Array.from(this.proposalEntries.values())
      .sort((a, b) => String(b.updated_at).localeCompare(String(a.updated_at)));
  }

  async upsertProposalEntry(entry, { actor, reason } = {}) {
    const previous = this.proposalEntries.get(entry.proposal_entry_id);
    const saved = previous
      ? {
        ...previous,
        proposal_status: entry.proposal_status,
        proposal_note: entry.proposal_note || '',
        updated_at: entry.updated_at,
        updated_by: entry.updated_by,
      }
      : entry;
    this.proposalEntries.set(saved.proposal_entry_id, saved);
    this.auditEvents.set(
      `audit_${this.auditEvents.size + 1}`,
      auditEvent(
        'PROPOSAL_ENTRY_UPDATED',
        'ProposalEntry',
        saved.proposal_entry_id,
        actor || saved.updated_by,
        previous ? sanitizeProposalEntryAuditValue(previous) : null,
        sanitizeProposalEntryAuditValue(saved),
        reason,
      ),
    );
    return saved;
  }

  async getEligibilityInput(submissionId) {
    const detail = await this.getAdminSubmissionDetail(submissionId);
    if (!detail) return null;
    return {
      submission: detail.submission,
      candidate: detail.candidate,
      responses: Object.fromEntries((detail.responses || []).map(response => [response.field_code, response.value])),
      documents: detail.documents || [],
    };
  }

  async saveEligibilityAssessment(assessment, { actor, reason } = {}) {
    const previous = this.eligibilityAssessments.get(assessment.eligibility_assessment_id);
    this.eligibilityAssessments.set(assessment.eligibility_assessment_id, assessment);
    this.auditEvents.set(
      `audit_${this.auditEvents.size + 1}`,
      auditEvent(
        'ELIGIBILITY_ASSESSED',
        'EligibilityAssessment',
        assessment.eligibility_assessment_id,
        actor || assessment.assessed_by,
        previous ? sanitizeEligibilityAuditValue(previous) : null,
        sanitizeEligibilityAuditValue(assessment),
        reason,
      ),
    );
    return assessment;
  }

  async updateEligibilityReview(assessmentId, { status, note, actor, reason }) {
    const allowed = new Set([
      'READY_FOR_TECHNICAL_REVIEW',
      'BLOCKED_BY_MISSING_REQUIREMENTS',
      'REQUIRES_MANUAL_REVIEW',
    ]);
    if (!allowed.has(status)) {
      const error = new Error('Invalid eligibility status.');
      error.statusCode = 400;
      error.code = 'INVALID_ELIGIBILITY_STATUS';
      throw error;
    }

    const current = this.eligibilityAssessments.get(assessmentId);
    if (!current) {
      const error = new Error('Eligibility assessment not found.');
      error.statusCode = 404;
      error.code = 'NOT_FOUND';
      throw error;
    }

    const updated = {
      ...current,
      status,
      manual_status: status,
      manual_note: String(note || ''),
      reviewed_at: new Date().toISOString(),
      reviewed_by: actor || 'ADMIN',
    };
    this.eligibilityAssessments.set(assessmentId, updated);
    this.auditEvents.set(
      `audit_${this.auditEvents.size + 1}`,
      auditEvent(
        'ELIGIBILITY_REVIEW_UPDATED',
        'EligibilityAssessment',
        assessmentId,
        actor,
        sanitizeEligibilityAuditValue(current),
        sanitizeEligibilityAuditValue(updated),
        reason,
      ),
    );
    return updated;
  }

  async recordDocumentOpen(documentId, { actor, reason }) {
    const current = this.documents.get(documentId);
    if (!current) {
      const error = new Error('Document not found.');
      error.statusCode = 404;
      error.code = 'NOT_FOUND';
      throw error;
    }

    this.auditEvents.set(
      `audit_${this.auditEvents.size + 1}`,
      auditEvent('DOCUMENT_OPENED', 'Document', documentId, actor || 'ADMIN', null, sanitizeDocumentAuditValue(current), reason),
    );
    return { status: 'ok' };
  }

  async updateDocumentStatus(documentId, { status, actor, reason }) {
    const allowed = new Set(['RECEIVED', 'VALIDATED', 'REJECTED', 'NEEDS_REVIEW']);
    if (!allowed.has(status)) {
      const error = new Error('Invalid document status.');
      error.statusCode = 400;
      error.code = 'INVALID_DOCUMENT_STATUS';
      throw error;
    }

    const current = this.documents.get(documentId);
    if (!current) {
      const error = new Error('Document not found.');
      error.statusCode = 404;
      error.code = 'NOT_FOUND';
      throw error;
    }

    const previousValue = sanitizeDocumentAuditValue(current);
    const updated = {
      ...current,
      status,
      reviewed_at: new Date().toISOString(),
      reviewed_by: actor || 'ADMIN',
    };
    this.documents.set(documentId, updated);
    this.auditEvents.set(
      `audit_${this.auditEvents.size + 1}`,
      auditEvent('DOCUMENT_STATUS_UPDATED', 'Document', documentId, actor, previousValue, sanitizeDocumentAuditValue(updated), reason),
    );
    return updated;
  }

  async updateNormalizationIssueReview(issueId, { reviewStatus, reviewNote, actor, reason }) {
    const allowed = new Set(['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'NEEDS_SOURCE_REVIEW']);
    if (!allowed.has(reviewStatus)) {
      const error = new Error('Invalid issue review status.');
      error.statusCode = 400;
      error.code = 'INVALID_ISSUE_STATUS';
      throw error;
    }

    const current = this.issues.get(issueId);
    if (!current) {
      const error = new Error('Normalization issue not found.');
      error.statusCode = 404;
      error.code = 'NOT_FOUND';
      throw error;
    }

    const previousValue = sanitizeIssueAuditValue(current);
    const updated = {
      ...current,
      review_status: reviewStatus,
      review_note: String(reviewNote || ''),
      reviewed_at: new Date().toISOString(),
      reviewed_by: actor || 'ADMIN',
    };
    this.issues.set(issueId, updated);
    this.auditEvents.set(
      `audit_${this.auditEvents.size + 1}`,
      auditEvent('NORMALIZATION_ISSUE_REVIEW_UPDATED', 'NormalizationIssue', issueId, actor, previousValue, sanitizeIssueAuditValue(updated), reason),
    );
    return updated;
  }
}

function auditEvent(action, entityType, entityId, actor, previousValue, newValue, reason) {
  return {
    audit_event_id: `audit_${action}_${entityId}_${Date.now()}`,
    action,
    entity_type: entityType,
    entity_id: entityId,
    occurred_at: new Date().toISOString(),
    source_channel: 'ADMIN_UI',
    actor: actor || 'ADMIN',
    previous_value: previousValue || null,
    new_value: newValue || null,
    reason: reason || '',
  };
}

function sanitizeDocumentAuditValue(document) {
  return {
    document_id: document.document_id,
    candidate_id: document.candidate_id,
    document_type: document.document_type,
    status: document.status,
    reviewed_at: document.reviewed_at || null,
    reviewed_by: document.reviewed_by || '',
  };
}

function sanitizeIssueAuditValue(issue) {
  return {
    normalization_issue_id: issue.normalization_issue_id,
    submission_id: issue.submission_id,
    candidate_id: issue.candidate_id,
    field_code: issue.field_code,
    code: issue.code,
    severity: issue.severity,
    review_status: issue.review_status || 'OPEN',
    review_note: issue.review_note || '',
    reviewed_at: issue.reviewed_at || null,
    reviewed_by: issue.reviewed_by || '',
  };
}

function sanitizeEligibilityAuditValue(assessment) {
  return {
    eligibility_assessment_id: assessment.eligibility_assessment_id,
    candidate_id: assessment.candidate_id,
    submission_id: assessment.submission_id,
    status: assessment.status,
    rule_version: assessment.rule_version,
    assessed_at: assessment.assessed_at || null,
    assessed_by: assessment.assessed_by || '',
    manual_status: assessment.manual_status || '',
    manual_note: assessment.manual_note || '',
    reviewed_at: assessment.reviewed_at || null,
    reviewed_by: assessment.reviewed_by || '',
  };
}

function sanitizeCriterionEvaluationAuditValue(evaluation) {
  return {
    criterion_evaluation_id: evaluation.criterion_evaluation_id,
    candidate_id: evaluation.candidate_id,
    submission_id: evaluation.submission_id,
    criterion_id: evaluation.criterion_id,
    status: evaluation.status,
    score: evaluation.score,
    evaluated_at: evaluation.evaluated_at || null,
    evaluated_by: evaluation.evaluated_by || '',
  };
}

function sanitizeEvaluationResultAuditValue(result) {
  return {
    evaluation_result_id: result.evaluation_result_id,
    candidate_id: result.candidate_id,
    submission_id: result.submission_id,
    status: result.status,
    completed_criteria: result.completed_criteria,
    total_criteria: result.total_criteria,
    total_score: result.total_score ?? null,
    rule_version: result.rule_version || '',
    calculation_method: result.calculation_method || '',
    validation_status: result.validation_status || 'PENDING_TECHNICAL_VALIDATION',
    validation_note: result.validation_note || '',
    validated_at: result.validated_at || null,
    validated_by: result.validated_by || '',
    calculated_at: result.calculated_at || null,
    calculated_by: result.calculated_by || '',
  };
}

function sanitizeProposalEntryAuditValue(entry) {
  return {
    proposal_entry_id: entry.proposal_entry_id,
    candidate_id: entry.candidate_id,
    submission_id: entry.submission_id,
    evaluation_result_id: entry.evaluation_result_id,
    proposal_status: entry.proposal_status,
    proposed_at: entry.proposed_at || null,
    proposed_by: entry.proposed_by || '',
    updated_at: entry.updated_at || null,
    updated_by: entry.updated_by || '',
  };
}

function sanitizeWorkshopRegistrationAuditValue(registration) {
  return {
    registration_id: registration.registration_id,
    source_channel: registration.source_channel,
    source_reference: registration.source_reference,
    registered_at: registration.registered_at,
    updated_at: registration.updated_at || null,
  };
}

function summarizeWorkshopRegistrations(registrations) {
  const byWorkshop = new Map();
  for (const registration of registrations || []) {
    for (const participation of registration.participations || []) {
      const current = byWorkshop.get(participation.workshop_id) || {
        workshop_id: participation.workshop_id,
        total: 0,
        presencial: 0,
        virtual: 0,
        by_participant_type: {},
      };
      current.total += 1;
      if (participation.modality === 'Presencial') current.presencial += 1;
      if (participation.modality === 'Virtual') current.virtual += 1;
      const participantType = registration.participant_type || 'Sin clasificar';
      current.by_participant_type[participantType] = (current.by_participant_type[participantType] || 0) + 1;
      byWorkshop.set(participation.workshop_id, current);
    }
  }
  return Array.from(byWorkshop.values()).map(item => ({
    ...item,
    by_participant_type: Object.entries(item.by_participant_type)
      .map(([key, value]) => ({ key, value }))
      .sort((a, b) => b.value - a.value || a.key.localeCompare(b.key)),
  }));
}

function stableHash(value) {
  let hashValue = 0;
  const source = String(value || '');
  for (let index = 0; index < source.length; index += 1) {
    hashValue = ((hashValue << 5) - hashValue + source.charCodeAt(index)) | 0;
  }
  return Math.abs(hashValue).toString(16).padStart(8, '0');
}

function repositoryError(statusCode, code, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

function latestEligibility(items) {
  return items.sort((a, b) => String(b.assessed_at).localeCompare(String(a.assessed_at)))[0] || null;
}

function latestEvaluationResult(items) {
  return items.sort((a, b) => String(b.calculated_at).localeCompare(String(a.calculated_at)))[0] || null;
}

function latestDocument(documents, documentType) {
  return documents
    .filter(document => document.document_type === documentType)
    .sort((a, b) => String(b.reviewed_at || b.received_at).localeCompare(String(a.reviewed_at || a.received_at)))[0] || null;
}

function sanitizeAdminUser(user) {
  return {
    admin_user_id: user.admin_user_id,
    username: user.username,
    role: user.role,
    active: !!user.active,
    created_at: user.created_at || '',
    updated_at: user.updated_at || '',
  };
}

function validateAdminRole(role) {
  if (!['ADMIN', 'REVIEWER', 'INTAKE', 'VIEWER'].includes(role)) {
    const error = new Error('Invalid admin role.');
    error.statusCode = 400;
    error.code = 'INVALID_ADMIN_ROLE';
    throw error;
  }
}

function rebindImportedSubmission(imported, submissionId) {
  const rawHash = imported.raw?.raw_hash || JSON.stringify(imported.raw?.raw_payload || {});
  return {
    ...imported,
    submission: {
      ...imported.submission,
      submission_id: submissionId,
    },
    raw: imported.raw ? {
      ...imported.raw,
      submission_raw_id: `raw_${submissionId}_${rawHash}`,
      submission_id: submissionId,
    } : null,
    responses: (imported.responses || []).map(response => ({
      ...response,
      candidate_response_id: `resp_${submissionId}_${response.field_code}`,
      submission_id: submissionId,
    })),
    issues: (imported.issues || []).map(issue => ({
      ...issue,
      normalization_issue_id: `issue_${submissionId}_${issue.code}_${issue.field_code}`,
      submission_id: submissionId,
    })),
  };
}

module.exports = {
  MemoryRepository,
};
