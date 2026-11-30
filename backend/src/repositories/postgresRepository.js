const crypto = require('node:crypto');

class PostgresRepository {
  constructor(databaseUrl) {
    if (!databaseUrl) throw new Error('DATABASE_URL is required for PostgresRepository.');
    const { Pool } = require('pg');
    this.pool = new Pool({ connectionString: databaseUrl });
  }

  async saveImportedSubmission(imported) {
    const submissionId = imported.submission?.submission_id || imported.submission_id;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');

      if (imported.submission) {
        const existingByReference = await client.query(
          `select submission_id
           from submissions
           where source_channel = $1 and source_reference = $2`,
          [imported.submission.source_channel, imported.submission.source_reference],
        );
        if (existingByReference.rowCount > 0 && existingByReference.rows[0].submission_id !== submissionId) {
          const rebound = rebindImportedSubmission(imported, existingByReference.rows[0].submission_id);
          await replaceImportedSubmission(client, rebound);
          await client.query('COMMIT');
          return { status: 'REPROCESSED', imported: rebound };
        }
      }

      const existing = await client.query(
        'select submission_id from submissions where submission_id = $1',
        [submissionId],
      );
      if (existing.rowCount > 0) {
        await client.query('COMMIT');
        return { status: 'REIMPORTED', imported };
      }

      if (imported.candidate) {
        await client.query(
          `insert into candidates (
            candidate_id, first_name, second_name, first_surname, second_surname,
            identification_number, email, province, created_at, updated_at
          ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
          on conflict (candidate_id) do update set
            updated_at = excluded.updated_at`,
          [
            imported.candidate.candidate_id,
            imported.candidate.first_name,
            imported.candidate.second_name,
            imported.candidate.first_surname,
            imported.candidate.second_surname,
            imported.candidate.identification_number,
            imported.candidate.email,
            imported.candidate.province,
            imported.candidate.created_at,
            imported.candidate.updated_at,
          ],
        );
      }

      if (imported.submission) {
        await client.query(
          `insert into submissions (
            submission_id, candidate_id, source_channel, source_reference,
            received_at, normalization_status, created_at, updated_at
          ) values ($1,$2,$3,$4,$5,$6,$7,$8)`,
          [
            imported.submission.submission_id,
            imported.submission.candidate_id,
            imported.submission.source_channel,
            imported.submission.source_reference,
            imported.submission.received_at,
            imported.submission.normalization_status,
            imported.submission.created_at,
            imported.submission.updated_at,
          ],
        );
      }

      if (imported.raw) {
        await client.query(
          `insert into submission_raws (
            submission_raw_id, submission_id, source_channel, raw_payload,
            raw_hash, received_at
          ) values ($1,$2,$3,$4,$5,$6)
          on conflict (submission_raw_id) do nothing`,
          [
            imported.raw.submission_raw_id,
            imported.raw.submission_id,
            imported.raw.source_channel,
            JSON.stringify(imported.raw.raw_payload),
            imported.raw.raw_hash,
            imported.raw.received_at,
          ],
        );
      }

      for (const response of imported.responses || []) {
        await client.query(
          `insert into candidate_responses (
            candidate_response_id, candidate_id, submission_id, field_code, value
          ) values ($1,$2,$3,$4,$5)
          on conflict (candidate_response_id) do nothing`,
          [
            response.candidate_response_id,
            response.candidate_id,
            response.submission_id,
            response.field_code,
            JSON.stringify(response.value),
          ],
        );
      }

      for (const document of imported.documents || []) {
        await client.query(
          `insert into documents (
            document_id, candidate_id, document_type, source_channel,
            original_name, storage_reference, received_at, status
          ) values ($1,$2,$3,$4,$5,$6,$7,$8)
          on conflict (document_id) do nothing`,
          [
            document.document_id,
            document.candidate_id,
            document.document_type,
            document.source_channel,
            document.original_name,
            document.storage_reference,
            document.received_at,
            document.status,
          ],
        );
      }

      for (const issue of imported.issues || []) {
        await client.query(
          `insert into normalization_issues (
            normalization_issue_id, submission_id, candidate_id, field_code,
            code, severity, message, created_at
          ) values ($1,$2,$3,$4,$5,$6,$7,$8)
          on conflict (normalization_issue_id) do nothing`,
          [
            issue.normalization_issue_id,
            issue.submission_id,
            issue.candidate_id,
            issue.field_code,
            issue.code,
            issue.severity,
            issue.message,
            issue.created_at,
          ],
        );
      }

      for (const event of imported.auditEvents || []) {
        await client.query(
          `insert into audit_events (
            audit_event_id, action, entity_type, entity_id, occurred_at,
            source_channel, actor, previous_value, new_value, reason
          ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
          on conflict (audit_event_id) do nothing`,
          [
            event.audit_event_id,
            event.action,
            event.entity_type,
            event.entity_id,
            event.occurred_at,
            event.source_channel,
            event.actor,
            event.previous_value ? JSON.stringify(event.previous_value) : null,
            event.new_value ? JSON.stringify(event.new_value) : null,
            event.reason,
          ],
        );
      }

      await client.query('COMMIT');
      return { status: imported.status, imported };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async close() {
    await this.pool.end();
  }

  async ensureBootstrapAdminUser({ username, password, role }) {
    const now = new Date().toISOString();
    const adminUserId = `admin_${hash(`admin-user|${normalizeUsername(username)}`)}`;
    const passwordHash = hashPassword(password);
    await this.pool.query(
      `insert into admin_users (
        admin_user_id, username, password_hash, role, active, created_at, updated_at
      ) values ($1,$2,$3,$4,true,$5,$5)
      on conflict (username) do nothing`,
      [adminUserId, normalizeUsername(username), passwordHash, role || 'ADMIN', now],
    );
  }

  async findAdminUserByUsername(username) {
    const result = await this.pool.query(
      `select admin_user_id, username, password_hash, role, active
       from admin_users where username = $1`,
      [normalizeUsername(username)],
    );
    return result.rows[0] || null;
  }

  async listAdminUsers() {
    const result = await this.pool.query(
      `select admin_user_id, username, role, active, created_at, updated_at
       from admin_users
       order by username`,
    );
    return result.rows;
  }

  async createAdminUser({ username, password, role, actor, reason }) {
    validateAdminRole(role);
    const normalizedUsername = normalizeUsername(username);
    if (!normalizedUsername || !password) {
      const error = new Error('Username and password are required.');
      error.statusCode = 400;
      error.code = 'INVALID_ADMIN_USER';
      throw error;
    }

    const now = new Date().toISOString();
    const adminUserId = `admin_${hash(`admin-user|${normalizedUsername}`)}`;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const created = await client.query(
        `insert into admin_users (
          admin_user_id, username, password_hash, role, active, created_at, updated_at
        ) values ($1,$2,$3,$4,true,$5,$5)
        returning admin_user_id, username, role, active, created_at, updated_at`,
        [adminUserId, normalizedUsername, hashPassword(password), role, now],
      );
      await insertAuditEvent(client, {
        action: 'ADMIN_USER_CREATED',
        entityType: 'AdminUser',
        entityId: adminUserId,
        actor,
        previousValue: null,
        newValue: sanitizeAdminUserAuditValue(created.rows[0]),
        reason,
      });
      await client.query('COMMIT');
      return created.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23505') {
        const conflict = new Error('Admin username already exists.');
        conflict.statusCode = 409;
        conflict.code = 'ADMIN_USER_EXISTS';
        throw conflict;
      }
      throw error;
    } finally {
      client.release();
    }
  }

  async updateAdminUser(username, { password, role, active, actor, reason }) {
    if (role !== undefined) validateAdminRole(role);
    const normalizedUsername = normalizeUsername(username);
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(
        `select admin_user_id, username, role, active, created_at, updated_at
         from admin_users
         where username = $1
         for update`,
        [normalizedUsername],
      );
      if (current.rowCount === 0) {
        const error = new Error('Admin user not found.');
        error.statusCode = 404;
        error.code = 'NOT_FOUND';
        throw error;
      }

      const nextRole = role === undefined ? current.rows[0].role : role;
      const nextActive = active === undefined ? current.rows[0].active : !!active;
      const now = new Date().toISOString();
      const updated = await client.query(
        `update admin_users
         set role = $2,
           active = $3,
           password_hash = case when $4 = '' then password_hash else $4 end,
           updated_at = $5
         where username = $1
         returning admin_user_id, username, role, active, created_at, updated_at`,
        [normalizedUsername, nextRole, nextActive, password ? hashPassword(password) : '', now],
      );
      await insertAuditEvent(client, {
        action: 'ADMIN_USER_UPDATED',
        entityType: 'AdminUser',
        entityId: updated.rows[0].admin_user_id,
        actor,
        previousValue: sanitizeAdminUserAuditValue(current.rows[0]),
        newValue: sanitizeAdminUserAuditValue(updated.rows[0]),
        reason,
      });
      await client.query('COMMIT');
      return updated.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async createAdminSession(adminUserId, tokenHash, expiresAt) {
    const now = new Date().toISOString();
    const sessionId = `sess_${hash(`session|${adminUserId}|${tokenHash}|${now}`)}`;
    await this.pool.query(
      `insert into admin_sessions (
        admin_session_id, admin_user_id, session_token_hash, created_at, expires_at
      ) values ($1,$2,$3,$4,$5)`,
      [sessionId, adminUserId, tokenHash, now, expiresAt],
    );
    await this.pool.query(
      `insert into audit_events (
        audit_event_id, action, entity_type, entity_id, occurred_at,
        source_channel, actor, previous_value, new_value, reason
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        `audit_${hash(`ADMIN_LOGIN|${sessionId}|${now}`)}`,
        'ADMIN_LOGIN',
        'AdminSession',
        sessionId,
        now,
        'ADMIN_UI',
        adminUserId,
        null,
        JSON.stringify({ admin_user_id: adminUserId }),
        '',
      ],
    );
    return { admin_session_id: sessionId, admin_user_id: adminUserId, expires_at: expiresAt };
  }

  async findAdminSessionByTokenHash(tokenHash) {
    const result = await this.pool.query(
      `select
        s.admin_session_id,
        s.admin_user_id,
        s.expires_at,
        s.revoked_at,
        u.username,
        u.role,
        u.active
       from admin_sessions s
       join admin_users u on u.admin_user_id = s.admin_user_id
       where s.session_token_hash = $1`,
      [tokenHash],
    );
    return result.rows[0] || null;
  }

  async revokeAdminSession(tokenHash, actor) {
    const now = new Date().toISOString();
    const updated = await this.pool.query(
      `update admin_sessions
       set revoked_at = $2
       where session_token_hash = $1 and revoked_at is null
       returning admin_session_id, admin_user_id`,
      [tokenHash, now],
    );
    if (updated.rowCount === 0) return null;
    await this.pool.query(
      `insert into audit_events (
        audit_event_id, action, entity_type, entity_id, occurred_at,
        source_channel, actor, previous_value, new_value, reason
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        `audit_${hash(`ADMIN_LOGOUT|${updated.rows[0].admin_session_id}|${now}`)}`,
        'ADMIN_LOGOUT',
        'AdminSession',
        updated.rows[0].admin_session_id,
        now,
        'ADMIN_UI',
        actor || updated.rows[0].admin_user_id,
        null,
        JSON.stringify({ revoked_at: now }),
        '',
      ],
    );
    return updated.rows[0];
  }

  async getAdminSummary() {
    const result = await this.pool.query(`
      select
        (select count(*)::int from candidates) as candidates,
        (select count(*)::int from submissions) as submissions,
        (select count(*)::int from documents) as documents,
        (select count(*)::int from normalization_issues) as normalization_issues,
        (select count(*)::int from eligibility_assessments) as eligibility_assessments,
        (select count(*)::int from eligibility_assessments where status = 'READY_FOR_TECHNICAL_REVIEW') as eligibility_ready,
        (select count(*)::int from eligibility_assessments where status = 'BLOCKED_BY_MISSING_REQUIREMENTS') as eligibility_blocked,
        (select count(*)::int from eligibility_assessments where status = 'REQUIRES_MANUAL_REVIEW') as eligibility_review,
        (select count(*)::int from evaluation_results where status = 'COMPLETED') as evaluation_completed,
        (select count(*)::int from evaluation_results where status = 'IN_PROGRESS') as evaluation_in_progress,
        (select count(*)::int from evaluation_results where status = 'NEEDS_REVIEW') as evaluation_needs_review,
        (select count(*)::int from documents where status = 'NEEDS_REVIEW') as documents_needs_review,
        (select count(*)::int from documents where status = 'REJECTED') as documents_rejected,
        (select count(*)::int from normalization_issues where review_status in ('OPEN', 'NEEDS_SOURCE_REVIEW')) as open_issues
    `);
    return result.rows[0];
  }

  async listCalls() {
    const result = await this.pool.query('select * from calls order by created_at desc, code');
    return result.rows;
  }

  async createCall(payload, { actor } = {}) {
    const code = String(payload.code || '').trim().toUpperCase();
    const name = String(payload.name || '').trim();
    if (!code || !name) throw repositoryError(400, 'INVALID_CALL', 'Call code and name are required.');
    const now = new Date().toISOString();
    const callId = payload.call_id || `call_${hash(code)}`;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `insert into calls (
          call_id, code, name, description, status, opens_at, closes_at,
          created_at, created_by, updated_at, updated_by
        ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$8,$9)
        returning *`,
        [callId, code, name, String(payload.description || ''), payload.status || 'DRAFT',
          payload.opens_at || null, payload.closes_at || null, now, actor || 'ADMIN'],
      );
      await insertAuditEvent(client, {
        action: 'CALL_CREATED', entityType: 'Call', entityId: callId, actor,
        previousValue: null, newValue: result.rows[0], reason: 'Call created.',
      });
      await client.query('COMMIT');
      return result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23505') throw repositoryError(409, 'CALL_CODE_EXISTS', 'Call code already exists.');
      throw error;
    } finally {
      client.release();
    }
  }

  async listApplications(callId = '') {
    const values = [];
    const filter = callId ? 'where a.call_id = $1' : '';
    if (callId) values.push(callId);
    const [applications, links] = await Promise.all([
      this.pool.query(
        `select a.*, row_to_json(c) as candidate
         from applications a join candidates c on c.candidate_id = a.candidate_id
         ${filter} order by a.updated_at desc`, values,
      ),
      this.pool.query(
        `select aps.*, row_to_json(s) as submission
         from application_submissions aps
         join submissions s on s.submission_id = aps.submission_id
         order by s.received_at`,
      ),
    ]);
    return applications.rows.map(application => ({
      ...application,
      submissions: links.rows.filter(link => link.application_id === application.application_id),
    }));
  }

  async createApplication(payload, { actor } = {}) {
    const now = new Date().toISOString();
    const applicationId = payload.application_id || `application_${hash(`${payload.call_id}|${payload.candidate_id}`)}`;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `insert into applications (
          application_id, call_id, candidate_id, status, note,
          created_at, created_by, updated_at, updated_by
        ) values ($1,$2,$3,$4,$5,$6,$7,$6,$7)
        on conflict (call_id, candidate_id) do update set updated_at = applications.updated_at
        returning *`,
        [applicationId, payload.call_id, payload.candidate_id, payload.status || 'RECEIVED',
          String(payload.note || ''), now, actor || 'ADMIN'],
      );
      await insertAuditEvent(client, {
        action: 'APPLICATION_CREATED', entityType: 'Application', entityId: result.rows[0].application_id,
        actor, previousValue: null, newValue: result.rows[0], reason: 'Application created.',
      });
      await client.query('COMMIT');
      return result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23503') throw repositoryError(404, 'APPLICATION_PARENT_NOT_FOUND', 'Call or candidate not found.');
      throw error;
    } finally {
      client.release();
    }
  }

  async associateSubmission(applicationId, submissionId, { actor, note } = {}) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const application = await client.query('select * from applications where application_id = $1 for update', [applicationId]);
      const submission = await client.query('select * from submissions where submission_id = $1 for update', [submissionId]);
      if (!application.rowCount) throw repositoryError(404, 'APPLICATION_NOT_FOUND', 'Application not found.');
      if (!submission.rowCount) throw repositoryError(404, 'SUBMISSION_NOT_FOUND', 'Submission not found.');
      if (submission.rows[0].candidate_id && submission.rows[0].candidate_id !== application.rows[0].candidate_id) {
        throw repositoryError(409, 'CANDIDATE_MISMATCH', 'Submission belongs to a different candidate.');
      }
      const previous = await client.query('select * from application_submissions where submission_id = $1', [submissionId]);
      const now = new Date().toISOString();
      const linkId = `application_submission_${hash(submissionId)}`;
      const result = await client.query(
        `insert into application_submissions (
          application_submission_id, application_id, submission_id, association_type,
          associated_at, associated_by, note
        ) values ($1,$2,$3,'MANUAL',$4,$5,$6)
        on conflict (submission_id) do update set
          application_id = excluded.application_id,
          association_type = excluded.association_type,
          associated_at = excluded.associated_at,
          associated_by = excluded.associated_by,
          note = excluded.note
        returning *`,
        [linkId, applicationId, submissionId, now, actor || 'ADMIN', String(note || '')],
      );
      await insertAuditEvent(client, {
        action: previous.rowCount ? 'APPLICATION_SUBMISSION_REASSOCIATED' : 'APPLICATION_SUBMISSION_ASSOCIATED',
        entityType: 'ApplicationSubmission', entityId: result.rows[0].application_submission_id,
        actor, previousValue: previous.rows[0] || null, newValue: result.rows[0], reason: note,
      });
      await client.query('COMMIT');
      return result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async listActivities() {
    const [activities, agenda, links] = await Promise.all([
      this.pool.query('select * from activities order by starts_at nulls last, title'),
      this.pool.query('select * from activity_agenda_items order by activity_id, position'),
      this.pool.query(`select ar.*, row_to_json(lr) as resource
        from activity_resources ar join library_resources lr on lr.library_resource_id = ar.library_resource_id
        order by ar.activity_id, ar.position, lr.title`),
    ]);
    return activities.rows.map(activity => ({
      ...activity,
      agenda: agenda.rows.filter(item => item.activity_id === activity.activity_id),
      resources: links.rows.filter(item => item.activity_id === activity.activity_id),
    }));
  }

  async saveActivity(payload, { actor } = {}) {
    const title = String(payload.title || '').trim();
    if (!title) throw repositoryError(400, 'INVALID_ACTIVITY', 'Activity title is required.');
    const now = new Date().toISOString();
    const activityId = payload.activity_id || `activity_${hash(`${title}|${now}`)}`;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const previous = await client.query('select * from activities where activity_id = $1 for update', [activityId]);
      const old = previous.rows[0] || {};
      const result = await client.query(
        `insert into activities (
          activity_id, activity_type, title, description, status, region, venue, room,
          starts_at, ends_at, timezone, modality, meeting_url, public_visible,
          created_at, created_by, updated_at, updated_by
        ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$15,$16)
        on conflict (activity_id) do update set
          activity_type=excluded.activity_type, title=excluded.title, description=excluded.description,
          status=excluded.status, region=excluded.region, venue=excluded.venue, room=excluded.room,
          starts_at=excluded.starts_at, ends_at=excluded.ends_at, timezone=excluded.timezone,
          modality=excluded.modality, meeting_url=excluded.meeting_url,
          public_visible=excluded.public_visible, updated_at=excluded.updated_at, updated_by=excluded.updated_by
        returning *`,
        [activityId, payload.activity_type || old.activity_type || 'WORKSHOP', title,
          String(payload.description ?? old.description ?? ''), payload.status || old.status || 'DRAFT',
          String(payload.region ?? old.region ?? ''), String(payload.venue ?? old.venue ?? ''),
          String(payload.room ?? old.room ?? ''), payload.starts_at ?? old.starts_at ?? null,
          payload.ends_at ?? old.ends_at ?? null, payload.timezone || old.timezone || 'America/Havana',
          String(payload.modality ?? old.modality ?? ''), String(payload.meeting_url ?? old.meeting_url ?? ''),
          payload.public_visible ?? old.public_visible ?? false, now, actor || 'ADMIN'],
      );
      await insertAuditEvent(client, {
        action: previous.rowCount ? 'ACTIVITY_UPDATED' : 'ACTIVITY_CREATED', entityType: 'Activity',
        entityId: activityId, actor, previousValue: previous.rows[0] || null,
        newValue: result.rows[0], reason: 'Activity saved.',
      });
      await client.query('COMMIT');
      return result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK'); throw error;
    } finally { client.release(); }
  }

  async replaceActivityAgenda(activityId, items, { actor } = {}) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const exists = await client.query('select activity_id from activities where activity_id = $1', [activityId]);
      if (!exists.rowCount) throw repositoryError(404, 'ACTIVITY_NOT_FOUND', 'Activity not found.');
      const previous = await client.query('select * from activity_agenda_items where activity_id = $1 order by position', [activityId]);
      await client.query('delete from activity_agenda_items where activity_id = $1', [activityId]);
      const saved = [];
      const now = new Date().toISOString();
      for (const [index, item] of (items || []).entries()) {
        if (!String(item.title || '').trim()) continue;
        const result = await client.query(
          `insert into activity_agenda_items (
            activity_agenda_item_id, activity_id, position, time_range, title, description, updated_at, updated_by
          ) values ($1,$2,$3,$4,$5,$6,$7,$8) returning *`,
          [`activity_agenda_${hash(`${activityId}|${index + 1}|${item.title}`)}`, activityId, index + 1,
            String(item.time_range || ''), String(item.title).trim(), String(item.description || ''), now, actor || 'ADMIN'],
        );
        saved.push(result.rows[0]);
      }
      await insertAuditEvent(client, {
        action: 'ACTIVITY_AGENDA_REPLACED', entityType: 'Activity', entityId: activityId, actor,
        previousValue: previous.rows, newValue: saved, reason: 'Activity agenda replaced.',
      });
      await client.query('COMMIT');
      return saved;
    } catch (error) {
      await client.query('ROLLBACK'); throw error;
    } finally { client.release(); }
  }

  async listLibrary() {
    const [folders, resources] = await Promise.all([
      this.pool.query('select * from library_folders order by position, name'),
      this.pool.query('select * from library_resources order by title'),
    ]);
    return { folders: folders.rows, resources: resources.rows };
  }

  async createLibraryFolder(payload, { actor } = {}) {
    const name = String(payload.name || '').trim();
    if (!name) throw repositoryError(400, 'INVALID_LIBRARY_FOLDER', 'Folder name is required.');
    const now = new Date().toISOString();
    const folderId = payload.library_folder_id || `folder_${hash(`${payload.parent_folder_id || 'root'}|${name}`)}`;
    try {
      const result = await this.pool.query(
        `insert into library_folders (
          library_folder_id, parent_folder_id, name, description, position, visible,
          created_at, created_by, updated_at, updated_by
        ) values ($1,$2,$3,$4,$5,$6,$7,$8,$7,$8) returning *`,
        [folderId, payload.parent_folder_id || null, name, String(payload.description || ''),
          Number(payload.position) || 0, payload.visible !== false, now, actor || 'ADMIN'],
      );
      return result.rows[0];
    } catch (error) {
      if (error.code === '23503') throw repositoryError(404, 'PARENT_FOLDER_NOT_FOUND', 'Parent folder not found.');
      if (error.code === '23505') throw repositoryError(409, 'LIBRARY_FOLDER_EXISTS', 'Folder already exists.');
      throw error;
    }
  }

  async saveLibraryResource(payload, { actor } = {}) {
    const title = String(payload.title || '').trim();
    if (!title) throw repositoryError(400, 'INVALID_LIBRARY_RESOURCE', 'Resource title is required.');
    const now = new Date().toISOString();
    const resourceId = payload.library_resource_id || `resource_${hash(`${title}|${now}`)}`;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const previous = await client.query('select * from library_resources where library_resource_id = $1 for update', [resourceId]);
      const old = previous.rows[0] || {};
      const result = await client.query(
        `insert into library_resources (
          library_resource_id, library_folder_id, title, description, resource_type,
          original_name, storage_reference, public_url, version_label, status, visible,
          created_at, created_by, updated_at, updated_by
        ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$12,$13)
        on conflict (library_resource_id) do update set
          library_folder_id=excluded.library_folder_id, title=excluded.title,
          description=excluded.description, resource_type=excluded.resource_type,
          original_name=excluded.original_name, storage_reference=excluded.storage_reference,
          public_url=excluded.public_url, version_label=excluded.version_label,
          status=excluded.status, visible=excluded.visible,
          updated_at=excluded.updated_at, updated_by=excluded.updated_by
        returning *`,
        [resourceId, payload.library_folder_id ?? old.library_folder_id ?? null, title,
          String(payload.description ?? old.description ?? ''), String(payload.resource_type ?? old.resource_type ?? ''),
          String(payload.original_name ?? old.original_name ?? ''), String(payload.storage_reference ?? old.storage_reference ?? ''),
          String(payload.public_url ?? old.public_url ?? ''), String(payload.version_label ?? old.version_label ?? ''),
          payload.status || old.status || 'ACTIVE', payload.visible ?? old.visible ?? true, now, actor || 'ADMIN'],
      );
      await insertAuditEvent(client, {
        action: previous.rowCount ? 'LIBRARY_RESOURCE_UPDATED' : 'LIBRARY_RESOURCE_CREATED',
        entityType: 'LibraryResource', entityId: resourceId, actor,
        previousValue: previous.rows[0] || null, newValue: result.rows[0], reason: 'Library resource saved.',
      });
      await client.query('COMMIT');
      return result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23503') throw repositoryError(404, 'LIBRARY_FOLDER_NOT_FOUND', 'Library folder not found.');
      throw error;
    } finally { client.release(); }
  }

  async associateActivityResource(activityId, resourceId, payload = {}, { actor } = {}) {
    const now = new Date().toISOString();
    const linkId = `activity_resource_${hash(`${activityId}|${resourceId}`)}`;
    try {
      const result = await this.pool.query(
        `insert into activity_resources (
          activity_resource_id, activity_id, library_resource_id, position, visible, associated_at, associated_by
        ) values ($1,$2,$3,$4,$5,$6,$7)
        on conflict (activity_id, library_resource_id) do update set
          position=excluded.position, visible=excluded.visible,
          associated_at=excluded.associated_at, associated_by=excluded.associated_by
        returning *`,
        [linkId, activityId, resourceId, Number(payload.position) || 0, payload.visible !== false, now, actor || 'ADMIN'],
      );
      return result.rows[0];
    } catch (error) {
      if (error.code === '23503') throw repositoryError(404, 'ACTIVITY_OR_RESOURCE_NOT_FOUND', 'Activity or resource not found.');
      throw error;
    }
  }

  async savePerson(payload, { actor } = {}) {
    const firstName = String(payload.first_name || '').trim();
    const lastNames = String(payload.last_names || '').trim();
    if (!firstName || !lastNames) throw repositoryError(400, 'INVALID_PERSON', 'First name and last names are required.');
    const now = new Date().toISOString();
    const personId = payload.person_id || `person_${hash(`${payload.identification_number || ''}|${payload.email || ''}|${firstName}|${lastNames}|${now}`)}`;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const previous = await client.query('select * from people where person_id = $1 for update', [personId]);
      const old = previous.rows[0] || {};
      const result = await client.query(
        `insert into people (
          person_id, first_name, last_names, identification_number, email, phone,
          province, municipality, institution, active, created_at, created_by, updated_at, updated_by
        ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$11,$12)
        on conflict (person_id) do update set
          first_name=excluded.first_name, last_names=excluded.last_names,
          identification_number=excluded.identification_number, email=excluded.email,
          phone=excluded.phone, province=excluded.province, municipality=excluded.municipality,
          institution=excluded.institution, active=excluded.active,
          updated_at=excluded.updated_at, updated_by=excluded.updated_by
        returning *`,
        [personId, firstName, lastNames, String(payload.identification_number ?? old.identification_number ?? ''),
          String(payload.email ?? old.email ?? '').trim().toLowerCase(), String(payload.phone ?? old.phone ?? ''),
          String(payload.province ?? old.province ?? ''), String(payload.municipality ?? old.municipality ?? ''),
          String(payload.institution ?? old.institution ?? ''), payload.active ?? old.active ?? true,
          now, actor || 'ADMIN'],
      );
      await insertAuditEvent(client, {
        action: previous.rowCount ? 'PERSON_UPDATED' : 'PERSON_CREATED', entityType: 'Person',
        entityId: personId, actor, previousValue: previous.rows[0] || null,
        newValue: result.rows[0], reason: 'Person saved.',
      });
      await client.query('COMMIT');
      return result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK'); throw error;
    } finally { client.release(); }
  }

  async listPeople() {
    const result = await this.pool.query('select * from people order by last_names, first_name');
    return result.rows;
  }

  async linkPersonSource(personId, payload, { actor } = {}) {
    const sourceType = String(payload.source_type || '').trim().toUpperCase();
    const sourceId = String(payload.source_id || '').trim();
    if (!sourceType || !sourceId) throw repositoryError(400, 'INVALID_PERSON_SOURCE', 'Source type and source id are required.');
    const linkId = `person_source_${hash(`${sourceType}|${sourceId}`)}`;
    try {
      const result = await this.pool.query(
        `insert into person_source_links (
          person_source_link_id, person_id, source_type, source_id, linked_at, linked_by
        ) values ($1,$2,$3,$4,$5,$6)
        on conflict (source_type, source_id) do update set source_id=excluded.source_id
        returning *`,
        [linkId, personId, sourceType, sourceId, new Date().toISOString(), actor || 'ADMIN'],
      );
      if (result.rows[0].person_id !== personId) {
        throw repositoryError(409, 'PERSON_SOURCE_ALREADY_LINKED', 'Source is linked to another person.');
      }
      return result.rows[0];
    } catch (error) {
      if (error.code === '23503') throw repositoryError(404, 'PERSON_NOT_FOUND', 'Person not found.');
      throw error;
    }
  }

  async saveActivityEnrollment(payload, { actor } = {}) {
    const now = new Date().toISOString();
    const enrollmentId = payload.activity_enrollment_id || `enrollment_${hash(`${payload.activity_id}|${payload.person_id}`)}`;
    try {
      const result = await this.pool.query(
        `insert into activity_enrollments (
          activity_enrollment_id, activity_id, person_id, participant_type, modality,
          status, note, enrolled_at, enrolled_by, updated_at, updated_by
        ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$8,$9)
        on conflict (activity_id, person_id) do update set
          participant_type=excluded.participant_type, modality=excluded.modality,
          status=excluded.status, note=excluded.note,
          updated_at=excluded.updated_at, updated_by=excluded.updated_by
        returning *`,
        [enrollmentId, payload.activity_id, payload.person_id, payload.participant_type || 'STUDENT',
          String(payload.modality || ''), payload.status || 'ENROLLED', String(payload.note || ''),
          now, actor || 'ADMIN'],
      );
      return result.rows[0];
    } catch (error) {
      if (error.code === '23503') throw repositoryError(404, 'ACTIVITY_OR_PERSON_NOT_FOUND', 'Activity or person not found.');
      throw error;
    }
  }

  async listActivityEnrollments(activityId = '') {
    const params = activityId ? [activityId] : [];
    const where = activityId ? 'where ae.activity_id = $1' : '';
    const [enrollments, grades, results] = await Promise.all([
      this.pool.query(`select ae.*, row_to_json(p) as person from activity_enrollments ae
        join people p on p.person_id = ae.person_id ${where} order by p.last_names, p.first_name`, params),
      this.pool.query('select * from academic_grades order by updated_at'),
      this.pool.query('select * from academic_completion_results'),
    ]);
    return enrollments.rows.map(enrollment => ({
      ...enrollment,
      grades: grades.rows.filter(item => item.activity_enrollment_id === enrollment.activity_enrollment_id),
      completion_result: results.rows.find(item => item.activity_enrollment_id === enrollment.activity_enrollment_id) || null,
    }));
  }

  async saveAcademicAssessment(payload, { actor } = {}) {
    const title = String(payload.title || '').trim();
    if (!title) throw repositoryError(400, 'INVALID_ASSESSMENT', 'Assessment title is required.');
    const maximumScore = payload.maximum_score === null || payload.maximum_score === undefined ? null : Number(payload.maximum_score);
    const weightPercent = payload.weight_percent === null || payload.weight_percent === undefined ? null : Number(payload.weight_percent);
    if (maximumScore !== null && (!Number.isFinite(maximumScore) || maximumScore <= 0)) throw repositoryError(400, 'INVALID_MAXIMUM_SCORE', 'Maximum score must be greater than zero.');
    if (weightPercent !== null && (!Number.isFinite(weightPercent) || weightPercent < 0 || weightPercent > 100)) throw repositoryError(400, 'INVALID_WEIGHT', 'Weight must be between zero and 100.');
    const now = new Date().toISOString();
    const assessmentId = payload.academic_assessment_id || `assessment_${hash(`${payload.activity_id}|${title}|${now}`)}`;
    try {
      const result = await this.pool.query(
        `insert into academic_assessments (
          academic_assessment_id, activity_id, title, description, maximum_score,
          weight_percent, required, position, status, created_at, created_by, updated_at, updated_by
        ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$10,$11)
        on conflict (academic_assessment_id) do update set
          title=excluded.title, description=excluded.description, maximum_score=excluded.maximum_score,
          weight_percent=excluded.weight_percent, required=excluded.required, position=excluded.position,
          status=excluded.status, updated_at=excluded.updated_at, updated_by=excluded.updated_by
        returning *`,
        [assessmentId, payload.activity_id, title, String(payload.description || ''), maximumScore,
          weightPercent, payload.required !== false, Number(payload.position) || 0, payload.status || 'ACTIVE',
          now, actor || 'ADMIN'],
      );
      return result.rows[0];
    } catch (error) {
      if (error.code === '23503') throw repositoryError(404, 'ACTIVITY_NOT_FOUND', 'Activity not found.');
      throw error;
    }
  }

  async listAcademicAssessments(activityId) {
    const result = await this.pool.query(
      `select * from academic_assessments where ($1 = '' or activity_id = $1) order by position, title`,
      [activityId || ''],
    );
    return result.rows;
  }

  async saveAcademicGrade(enrollmentId, assessmentId, payload, { actor } = {}) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const enrollment = await client.query('select * from activity_enrollments where activity_enrollment_id = $1', [enrollmentId]);
      const assessment = await client.query('select * from academic_assessments where academic_assessment_id = $1', [assessmentId]);
      if (!enrollment.rowCount) throw repositoryError(404, 'ENROLLMENT_NOT_FOUND', 'Enrollment not found.');
      if (!assessment.rowCount) throw repositoryError(404, 'ASSESSMENT_NOT_FOUND', 'Assessment not found.');
      if (enrollment.rows[0].activity_id !== assessment.rows[0].activity_id) throw repositoryError(409, 'ASSESSMENT_ACTIVITY_MISMATCH', 'Assessment does not belong to the enrollment activity.');
      const score = payload.score === null || payload.score === undefined ? null : Number(payload.score);
      if (score !== null && (!Number.isFinite(score) || score < 0 || (assessment.rows[0].maximum_score !== null && score > Number(assessment.rows[0].maximum_score)))) {
        throw repositoryError(400, 'INVALID_GRADE_SCORE', 'Score is outside the assessment range.');
      }
      const previous = await client.query(
        'select * from academic_grades where activity_enrollment_id = $1 and academic_assessment_id = $2',
        [enrollmentId, assessmentId],
      );
      const now = new Date().toISOString();
      const gradeId = previous.rows[0]?.academic_grade_id || `grade_${hash(`${enrollmentId}|${assessmentId}`)}`;
      const result = await client.query(
        `insert into academic_grades (
          academic_grade_id, activity_enrollment_id, academic_assessment_id, score, status,
          feedback, graded_at, graded_by, updated_at, updated_by
        ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$8)
        on conflict (activity_enrollment_id, academic_assessment_id) do update set
          score=excluded.score, status=excluded.status, feedback=excluded.feedback,
          graded_at=excluded.graded_at, graded_by=excluded.graded_by,
          updated_at=excluded.updated_at, updated_by=excluded.updated_by
        returning *`,
        [gradeId, enrollmentId, assessmentId, score, payload.status || (score === null ? 'PENDING' : 'GRADED'),
          String(payload.feedback || ''), score === null ? null : now, score === null ? '' : actor || 'ADMIN', now],
      );
      await insertAuditEvent(client, {
        action: previous.rowCount ? 'ACADEMIC_GRADE_UPDATED' : 'ACADEMIC_GRADE_CREATED',
        entityType: 'AcademicGrade', entityId: result.rows[0].academic_grade_id, actor,
        previousValue: previous.rows[0] || null, newValue: result.rows[0], reason: 'Academic grade saved.',
      });
      await client.query('COMMIT');
      return result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK'); throw error;
    } finally { client.release(); }
  }

  async saveAcademicCompletionResult(enrollmentId, payload, { actor } = {}) {
    const allowed = new Set(['PENDING', 'APPROVED', 'NOT_APPROVED']);
    if (!allowed.has(payload.result_status)) throw repositoryError(400, 'INVALID_ACADEMIC_RESULT', 'Invalid academic result.');
    const finalScore = payload.final_score === null || payload.final_score === undefined ? null : Number(payload.final_score);
    if (finalScore !== null && (!Number.isFinite(finalScore) || finalScore < 0)) {
      throw repositoryError(400, 'INVALID_FINAL_SCORE', 'Final score must be a non-negative number.');
    }
    const now = new Date().toISOString();
    const resultId = `completion_${hash(enrollmentId)}`;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const previous = await client.query('select * from academic_completion_results where activity_enrollment_id = $1', [enrollmentId]);
      const result = await client.query(
        `insert into academic_completion_results (
          academic_completion_result_id, activity_enrollment_id, final_score, result_status,
          decision_note, decided_at, decided_by, updated_at, updated_by
        ) values ($1,$2,$3,$4,$5,$6,$7,$8,$7)
        on conflict (activity_enrollment_id) do update set
          final_score=excluded.final_score, result_status=excluded.result_status,
          decision_note=excluded.decision_note, decided_at=excluded.decided_at,
          decided_by=excluded.decided_by, updated_at=excluded.updated_at, updated_by=excluded.updated_by
        returning *`,
        [resultId, enrollmentId, finalScore, payload.result_status,
          String(payload.decision_note || ''), payload.result_status === 'PENDING' ? null : now,
          payload.result_status === 'PENDING' ? '' : actor || 'ADMIN', now],
      );
      await insertAuditEvent(client, {
        action: 'ACADEMIC_COMPLETION_DECIDED', entityType: 'AcademicCompletionResult',
        entityId: result.rows[0].academic_completion_result_id, actor,
        previousValue: previous.rows[0] || null, newValue: result.rows[0], reason: payload.decision_note,
      });
      await client.query('COMMIT');
      return result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      if (error.code === '23503') throw repositoryError(404, 'ENROLLMENT_NOT_FOUND', 'Enrollment not found.');
      throw error;
    } finally { client.release(); }
  }

  async ensureDefaultWorkshops(workshops, defaultMaterials, actor) {
    const existing = await this.pool.query('select count(*)::int as count from workshops');
    if (existing.rows[0]?.count > 0) return;

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const now = new Date().toISOString();
      for (const workshop of workshops) {
        await client.query(
          `insert into workshops (
            workshop_id, title, region, venue, room, starts_at, ends_at,
            timezone, modality, meet_url, general_info, updated_at, updated_by
          ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
          on conflict (workshop_id) do nothing`,
          [
            workshop.workshop_id,
            workshop.title,
            workshop.region,
            workshop.venue,
            workshop.room,
            workshop.starts_at,
            workshop.ends_at,
            workshop.timezone,
            workshop.modality,
            workshop.meet_url,
            workshop.general_info,
            now,
            actor || 'SYSTEM_BOOTSTRAP',
          ],
        );
        for (const [index, item] of (workshop.agenda || []).entries()) {
          await client.query(
            `insert into workshop_agenda_items (
              agenda_item_id, workshop_id, position, time_range, title,
              description, updated_at, updated_by
            ) values ($1,$2,$3,$4,$5,$6,$7,$8)
            on conflict (agenda_item_id) do nothing`,
            [
              `agenda_${hash(`${workshop.workshop_id}|${index + 1}|${item.time_range}|${item.title}`)}`,
              workshop.workshop_id,
              index + 1,
              item.time_range,
              item.title,
              item.description || '',
              now,
              actor || 'SYSTEM_BOOTSTRAP',
            ],
          );
        }
        for (const [index, material] of (defaultMaterials || []).entries()) {
          await client.query(
            `insert into workshop_materials (
              material_id, workshop_id, title, description, material_type,
              url, visible, position, updated_at, updated_by
            ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
            on conflict (material_id) do nothing`,
            [
              `material_${hash(`${workshop.workshop_id}|${material.title}|${index + 1}`)}`,
              workshop.workshop_id,
              material.title,
              material.description || '',
              material.material_type || '',
              material.url || '',
              material.visible !== false,
              material.position || index + 1,
              now,
              actor || 'SYSTEM_BOOTSTRAP',
            ],
          );
        }
      }
      await insertAuditEvent(client, {
        action: 'WORKSHOPS_BOOTSTRAPPED',
        entityType: 'Workshop',
        entityId: 'workshops',
        actor: actor || 'SYSTEM_BOOTSTRAP',
        previousValue: null,
        newValue: { count: workshops.length },
        reason: 'Initial workshop baseline created.',
      });
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async listWorkshops() {
    const [workshops, agenda, materials] = await Promise.all([
      this.pool.query(`select * from workshops order by starts_at nulls last, workshop_id`),
      this.pool.query(`select * from workshop_agenda_items order by workshop_id, position, time_range`),
      this.pool.query(`select * from workshop_materials order by workshop_id, position, title`),
    ]);
    return workshops.rows.map(workshop => ({
      ...workshop,
      agenda: agenda.rows.filter(item => item.workshop_id === workshop.workshop_id),
      materials: materials.rows.filter(item => item.workshop_id === workshop.workshop_id),
    }));
  }

  async updateWorkshop(workshopId, payload, { actor, reason } = {}) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query('select * from workshops where workshop_id = $1 for update', [workshopId]);
      if (current.rowCount === 0) {
        const error = new Error('Workshop not found.');
        error.statusCode = 404;
        error.code = 'NOT_FOUND';
        throw error;
      }
      const now = new Date().toISOString();
      const updated = await client.query(
        `update workshops
         set title = $2, region = $3, venue = $4, room = $5,
           starts_at = $6, ends_at = $7, timezone = $8, modality = $9,
           meet_url = $10, general_info = $11, updated_at = $12, updated_by = $13
         where workshop_id = $1
         returning *`,
        [
          workshopId,
          payload.title,
          payload.region,
          payload.venue,
          payload.room,
          payload.starts_at,
          payload.ends_at,
          payload.timezone,
          payload.modality,
          payload.meet_url,
          payload.general_info,
          now,
          actor || 'ADMIN_UI',
        ],
      );
      await insertAuditEvent(client, {
        action: 'WORKSHOP_UPDATED',
        entityType: 'Workshop',
        entityId: workshopId,
        actor,
        previousValue: current.rows[0],
        newValue: updated.rows[0],
        reason,
      });
      await client.query('COMMIT');
      return updated.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async replaceWorkshopAgenda(workshopId, items, { actor, reason } = {}) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query('select * from workshop_agenda_items where workshop_id = $1 order by position', [workshopId]);
      await client.query('delete from workshop_agenda_items where workshop_id = $1', [workshopId]);
      const now = new Date().toISOString();
      const saved = [];
      for (const [index, item] of items.entries()) {
        const result = await client.query(
          `insert into workshop_agenda_items (
            agenda_item_id, workshop_id, position, time_range, title,
            description, updated_at, updated_by
          ) values ($1,$2,$3,$4,$5,$6,$7,$8)
          returning *`,
          [
            item.agenda_item_id || `agenda_${hash(`${workshopId}|${index + 1}|${item.time_range}|${item.title}|${now}`)}`,
            workshopId,
            index + 1,
            item.time_range,
            item.title,
            item.description,
            now,
            actor || 'ADMIN_UI',
          ],
        );
        saved.push(result.rows[0]);
      }
      await insertAuditEvent(client, {
        action: 'WORKSHOP_AGENDA_UPDATED',
        entityType: 'Workshop',
        entityId: workshopId,
        actor,
        previousValue: current.rows,
        newValue: saved,
        reason,
      });
      await client.query('COMMIT');
      return saved;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async upsertWorkshopMaterial(workshopId, payload, { actor, reason } = {}) {
    const now = new Date().toISOString();
    const materialId = payload.material_id || `material_${hash(`${workshopId}|${payload.title}|${now}`)}`;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query('select * from workshop_materials where material_id = $1 for update', [materialId]);
      const result = await client.query(
        `insert into workshop_materials (
          material_id, workshop_id, title, description, material_type,
          url, visible, position, updated_at, updated_by
        ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        on conflict (material_id) do update set
          title = excluded.title,
          description = excluded.description,
          material_type = excluded.material_type,
          url = excluded.url,
          visible = excluded.visible,
          position = excluded.position,
          updated_at = excluded.updated_at,
          updated_by = excluded.updated_by
        returning *`,
        [
          materialId,
          workshopId,
          payload.title,
          payload.description,
          payload.material_type,
          payload.url,
          payload.visible,
          payload.position,
          now,
          actor || 'ADMIN_UI',
        ],
      );
      await insertAuditEvent(client, {
        action: 'WORKSHOP_MATERIAL_SAVED',
        entityType: 'WorkshopMaterial',
        entityId: materialId,
        actor,
        previousValue: current.rows[0] || null,
        newValue: result.rows[0],
        reason,
      });
      await client.query('COMMIT');
      return result.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async deleteWorkshopMaterial(materialId, { actor, reason } = {}) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const deleted = await client.query('delete from workshop_materials where material_id = $1 returning *', [materialId]);
      if (deleted.rowCount > 0) {
        await insertAuditEvent(client, {
          action: 'WORKSHOP_MATERIAL_DELETED',
          entityType: 'WorkshopMaterial',
          entityId: materialId,
          actor,
          previousValue: deleted.rows[0],
          newValue: null,
          reason,
        });
      }
      await client.query('COMMIT');
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async saveWorkshopRegistration(normalized, { actor, reason } = {}) {
    const now = new Date().toISOString();
    const registrationId = `wreg_${hash(`workshop-registration|${normalized.registration.source_reference}`)}`;
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(
        `select registration_id, source_channel, source_reference, registered_at, updated_at
         from workshop_registrations
         where source_reference = $1
         for update`,
        [normalized.registration.source_reference],
      );
      const effectiveId = current.rows[0]?.registration_id || registrationId;
      const saved = await client.query(
        `insert into workshop_registrations (
          registration_id, source_channel, source_reference, raw_payload,
          registered_at, first_name, last_names, gender, age_range, phone,
          email, institution, position_title, province, participant_type,
          data_consent, image_consent, created_at, updated_at
        ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$18)
        on conflict (source_reference) do update set
          raw_payload = excluded.raw_payload,
          registered_at = excluded.registered_at,
          first_name = excluded.first_name,
          last_names = excluded.last_names,
          gender = excluded.gender,
          age_range = excluded.age_range,
          phone = excluded.phone,
          email = excluded.email,
          institution = excluded.institution,
          position_title = excluded.position_title,
          province = excluded.province,
          participant_type = excluded.participant_type,
          data_consent = excluded.data_consent,
          image_consent = excluded.image_consent,
          updated_at = excluded.updated_at
        returning *`,
        [
          effectiveId,
          normalized.registration.source_channel,
          normalized.registration.source_reference,
          JSON.stringify(normalized.registration.raw_payload),
          normalized.registration.registered_at,
          normalized.registration.first_name,
          normalized.registration.last_names,
          normalized.registration.gender,
          normalized.registration.age_range,
          normalized.registration.phone,
          normalized.registration.email,
          normalized.registration.institution,
          normalized.registration.position_title,
          normalized.registration.province,
          normalized.registration.participant_type,
          normalized.registration.data_consent,
          normalized.registration.image_consent,
          now,
        ],
      );

      await client.query('delete from workshop_registration_participations where registration_id = $1', [effectiveId]);
      const participations = [];
      for (const participation of normalized.participations || []) {
        const inserted = await client.query(
          `insert into workshop_registration_participations (
            participation_id, registration_id, workshop_id, modality
          ) values ($1,$2,$3,$4)
          returning *`,
          [
            `wpart_${hash(`${effectiveId}|${participation.workshop_id}`)}`,
            effectiveId,
            participation.workshop_id,
            participation.modality,
          ],
        );
        participations.push(inserted.rows[0]);
      }

      await insertAuditEvent(client, {
        action: current.rowCount > 0 ? 'WORKSHOP_REGISTRATION_REPROCESSED' : 'WORKSHOP_REGISTRATION_RECEIVED',
        entityType: 'WorkshopRegistration',
        entityId: effectiveId,
        actor: actor || 'API_WORKSHOP_REGISTRATION',
        previousValue: current.rows[0] || null,
        newValue: {
          registration_id: effectiveId,
          workshop_count: participations.length,
          has_issues: (normalized.issues || []).length > 0,
        },
        reason,
      });

      await client.query('COMMIT');
      return {
        status: current.rowCount > 0 ? 'REPROCESSED' : 'REGISTERED',
        registration: saved.rows[0],
        participations,
        issues: normalized.issues || [],
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async listWorkshopRegistrations() {
    const [registrations, participations] = await Promise.all([
      this.pool.query(`select * from workshop_registrations order by registered_at desc, last_names, first_name`),
      this.pool.query(`select * from workshop_registration_participations order by workshop_id, modality`),
    ]);
    return registrations.rows.map(registration => ({
      ...registration,
      participations: participations.rows.filter(item => item.registration_id === registration.registration_id),
    }));
  }

  async getWorkshopRegistrationSummary() {
    return summarizeWorkshopRegistrations(await this.listWorkshopRegistrations());
  }

  async listAdminSubmissions() {
    const result = await this.pool.query(`
      select
        s.submission_id,
        s.candidate_id,
        trim(concat_ws(' ',
          c.first_name,
          nullif(c.second_name, ''),
          c.first_surname,
          nullif(c.second_surname, '')
        )) as full_name,
        c.email,
        c.province,
        s.source_channel,
        s.source_reference,
        s.received_at,
        s.normalization_status,
        ea.status as eligibility_status,
        coalesce(er.status, 'NOT_STARTED') as evaluation_status,
        er.total_score,
        coalesce(er.validation_status, 'PENDING_TECHNICAL_VALIDATION') as evaluation_validation_status,
        string_agg(distinct d.status, ',' order by d.status) as document_statuses,
        count(distinct case when ni.review_status in ('OPEN', 'NEEDS_SOURCE_REVIEW') then ni.normalization_issue_id end)::int as open_issue_count,
        count(distinct ni.normalization_issue_id)::int as issue_count,
        count(distinct d.document_id)::int as document_count
      from submissions s
      left join candidates c on c.candidate_id = s.candidate_id
      left join normalization_issues ni on ni.submission_id = s.submission_id
      left join documents d on d.candidate_id = s.candidate_id
      left join lateral (
        select status
        from eligibility_assessments
        where submission_id = s.submission_id
        order by assessed_at desc
        limit 1
      ) ea on true
      left join lateral (
        select status, total_score, validation_status
        from evaluation_results
        where submission_id = s.submission_id
        order by calculated_at desc
        limit 1
      ) er on true
      group by
        s.submission_id,
        s.candidate_id,
        c.first_name,
        c.second_name,
        c.first_surname,
        c.second_surname,
        c.email,
        c.province,
        s.source_channel,
        s.source_reference,
        s.received_at,
        s.normalization_status,
        ea.status,
        er.status,
        er.total_score,
        er.validation_status
      order by s.received_at desc
      limit 500
    `);
    return result.rows;
  }

  async listReviewSummaries() {
    const result = await this.pool.query(`
      select
        s.submission_id,
        s.candidate_id,
        trim(concat_ws(' ',
          c.first_name,
          nullif(c.second_name, ''),
          c.first_surname,
          nullif(c.second_surname, '')
        )) as full_name,
        c.email,
        c.province,
        s.source_channel,
        s.received_at,
        s.normalization_status,
        coalesce(ea.status, 'SIN_EVALUAR') as eligibility_status,
        coalesce(er.evaluation_result_id, '') as evaluation_result_id,
        coalesce(er.status, 'NOT_STARTED') as evaluation_status,
        coalesce(er.completed_criteria, 0)::int as completed_criteria,
        coalesce(er.total_criteria, 0)::int as total_criteria,
        er.total_score,
        coalesce(er.validation_status, 'PENDING_TECHNICAL_VALIDATION') as evaluation_validation_status,
        coalesce(er.validation_note, '') as evaluation_validation_note,
        er.validated_at as evaluation_validated_at,
        coalesce(er.validated_by, '') as evaluation_validated_by,
        count(distinct d.document_id)::int as document_count,
        count(distinct case when d.status = 'VALIDATED' then d.document_id end)::int as documents_validated,
        count(distinct case when d.status = 'NEEDS_REVIEW' then d.document_id end)::int as documents_needs_review,
        count(distinct case when d.status = 'REJECTED' then d.document_id end)::int as documents_rejected,
        count(distinct case when ni.review_status in ('OPEN', 'NEEDS_SOURCE_REVIEW') then ni.normalization_issue_id end)::int as open_issue_count
      from submissions s
      left join candidates c on c.candidate_id = s.candidate_id
      left join documents d on d.candidate_id = s.candidate_id
      left join normalization_issues ni on ni.submission_id = s.submission_id
      left join lateral (
        select status
        from eligibility_assessments
        where submission_id = s.submission_id
        order by assessed_at desc
        limit 1
      ) ea on true
      left join lateral (
        select evaluation_result_id, status, completed_criteria, total_criteria, total_score,
          validation_status, validation_note, validated_at, validated_by
        from evaluation_results
        where submission_id = s.submission_id
        order by calculated_at desc
        limit 1
      ) er on true
      group by
        s.submission_id,
        s.candidate_id,
        c.first_name,
        c.second_name,
        c.first_surname,
        c.second_surname,
        c.email,
        c.province,
        s.source_channel,
        s.received_at,
        s.normalization_status,
        ea.status,
        er.status,
        er.evaluation_result_id,
        er.completed_criteria,
        er.total_criteria,
        er.total_score,
        er.validation_status,
        er.validation_note,
        er.validated_at,
        er.validated_by
      order by s.received_at desc
      limit 1000
    `);
    return result.rows;
  }

  async listDocumentReviewRows() {
    const result = await this.pool.query(`
      select
        s.submission_id,
        s.candidate_id,
        trim(concat_ws(' ',
          c.first_name,
          nullif(c.second_name, ''),
          c.first_surname,
          nullif(c.second_surname, '')
        )) as full_name,
        c.email,
        c.province,
        s.source_channel,
        s.received_at,
        coalesce(ea.status, 'SIN_EVALUAR') as eligibility_status,
        count(distinct d.document_id)::int as document_count,
        coalesce(ca.document_id, '') as carta_aval_id,
        coalesce(ca.status, 'MISSING') as carta_aval_status,
        coalesce(ca.original_name, '') as carta_aval_name,
        coalesce(ca.storage_reference, '') as carta_aval_reference,
        coalesce(cv.document_id, '') as curriculum_id,
        coalesce(cv.status, 'MISSING') as curriculum_status,
        coalesce(cv.original_name, '') as curriculum_name,
        coalesce(cv.storage_reference, '') as curriculum_reference
      from submissions s
      left join candidates c on c.candidate_id = s.candidate_id
      left join documents d on d.candidate_id = s.candidate_id
      left join lateral (
        select status
        from eligibility_assessments
        where submission_id = s.submission_id
        order by assessed_at desc
        limit 1
      ) ea on true
      left join lateral (
        select document_id, status, original_name, storage_reference, received_at, reviewed_at
        from documents
        where candidate_id = s.candidate_id and document_type = 'CARTA_AVAL'
        order by coalesce(reviewed_at, received_at) desc
        limit 1
      ) ca on true
      left join lateral (
        select document_id, status, original_name, storage_reference, received_at, reviewed_at
        from documents
        where candidate_id = s.candidate_id and document_type = 'CURRICULUM_VITAE'
        order by coalesce(reviewed_at, received_at) desc
        limit 1
      ) cv on true
      group by
        s.submission_id,
        s.candidate_id,
        c.first_name,
        c.second_name,
        c.first_surname,
        c.second_surname,
        c.email,
        c.province,
        s.source_channel,
        s.received_at,
        ea.status,
        ca.document_id,
        ca.status,
        ca.original_name,
        ca.storage_reference,
        cv.document_id,
        cv.status,
        cv.original_name,
        cv.storage_reference
      order by s.received_at desc
      limit 1000
    `);
    return result.rows;
  }

  async listEvaluationMatrixRows() {
    const result = await this.pool.query(`
      select
        s.submission_id,
        s.candidate_id,
        trim(concat_ws(' ',
          c.first_name,
          nullif(c.second_name, ''),
          c.first_surname,
          nullif(c.second_surname, '')
        )) as full_name,
        c.email,
        c.province,
        coalesce(resp.region, '') as region,
        coalesce(resp.municipality, '') as municipality,
        coalesce(resp.institution, '') as institution,
        coalesce(resp.institution_type, '') as institution_type,
        coalesce(resp.gender, '') as gender,
        coalesce(resp.age_range, '') as age_range,
        s.source_channel,
        s.received_at,
        coalesce(ea.status, 'SIN_EVALUAR') as eligibility_status,
        coalesce(er.evaluation_result_id, '') as evaluation_result_id,
        coalesce(er.status, 'NOT_STARTED') as evaluation_status,
        coalesce(er.completed_criteria, 0)::int as completed_criteria,
        coalesce(er.total_criteria, 0)::int as total_criteria,
        er.total_score,
        coalesce(er.validation_status, 'PENDING_TECHNICAL_VALIDATION') as evaluation_validation_status,
        coalesce(er.validation_note, '') as evaluation_validation_note,
        er.validated_at as evaluation_validated_at,
        coalesce(er.validated_by, '') as evaluation_validated_by,
        coalesce(
          jsonb_agg(
            jsonb_build_object(
              'criterion_evaluation_id', ce.criterion_evaluation_id,
              'criterion_id', ce.criterion_id,
              'criterion_label', ce.criterion_label,
              'weight_percent', ce.weight_percent,
              'score', ce.score,
              'status', ce.status,
              'evidence_summary', ce.evidence_summary,
              'evaluated_at', ce.evaluated_at,
              'evaluated_by', ce.evaluated_by
            )
            order by ce.criterion_id
          ) filter (where ce.criterion_evaluation_id is not null),
          '[]'::jsonb
        ) as criteria
      from submissions s
      left join candidates c on c.candidate_id = s.candidate_id
      left join lateral (
        select status
        from eligibility_assessments
        where submission_id = s.submission_id
        order by assessed_at desc
        limit 1
      ) ea on true
      left join lateral (
        select evaluation_result_id, status, completed_criteria, total_criteria, total_score,
          validation_status, validation_note, validated_at, validated_by
        from evaluation_results
        where submission_id = s.submission_id
        order by calculated_at desc
        limit 1
      ) er on true
      left join lateral (
        select
          max(value #>> '{}') filter (where field_code = 'FDF-10') as municipality,
          max(value #>> '{}') filter (where field_code = 'FDF-08') as region,
          max(value #>> '{}') filter (where field_code = 'FDF-12') as institution,
          max(value #>> '{}') filter (where field_code = 'FDF-13') as institution_type,
          max(value #>> '{}') filter (where field_code = 'FDF-35') as gender,
          max(value #>> '{}') filter (where field_code = 'FDF-36') as age_range
        from candidate_responses
        where submission_id = s.submission_id
          and field_code in ('FDF-08', 'FDF-10', 'FDF-12', 'FDF-13', 'FDF-35', 'FDF-36')
      ) resp on true
      left join criterion_evaluations ce on ce.submission_id = s.submission_id
      group by
        s.submission_id,
        s.candidate_id,
        c.first_name,
        c.second_name,
        c.first_surname,
        c.second_surname,
        c.email,
        c.province,
        resp.region,
        resp.municipality,
        resp.institution,
        resp.institution_type,
        resp.gender,
        resp.age_range,
        s.source_channel,
        s.received_at,
        ea.status,
        er.evaluation_result_id,
        er.status,
        er.completed_criteria,
        er.total_criteria,
        er.total_score,
        er.validation_status,
        er.validation_note,
        er.validated_at,
        er.validated_by
      order by s.received_at desc
      limit 1000
    `);
    return result.rows;
  }

  async listNormalizationIssueRows() {
    const result = await this.pool.query(`
      select
        ni.normalization_issue_id,
        ni.submission_id,
        ni.candidate_id,
        trim(concat_ws(' ',
          c.first_name,
          nullif(c.second_name, ''),
          c.first_surname,
          nullif(c.second_surname, '')
        )) as full_name,
        c.email,
        c.province,
        s.source_channel,
        s.source_reference,
        ni.field_code,
        ni.code,
        ni.severity,
        ni.message,
        ni.created_at,
        coalesce(ni.review_status, 'OPEN') as review_status,
        coalesce(ni.review_note, '') as review_note,
        ni.reviewed_at,
        coalesce(ni.reviewed_by, '') as reviewed_by
      from normalization_issues ni
      left join submissions s on s.submission_id = ni.submission_id
      left join candidates c on c.candidate_id = ni.candidate_id
      order by ni.created_at desc
      limit 1000
    `);
    return result.rows;
  }

  async getAdminSubmissionDetail(submissionId) {
    const submission = await this.pool.query(
      `select * from submissions where submission_id = $1`,
      [submissionId],
    );
    if (submission.rowCount === 0) return null;

    const candidate = await this.pool.query(
      `select * from candidates where candidate_id = $1`,
      [submission.rows[0].candidate_id],
    );
    const responses = await this.pool.query(
      `select candidate_response_id, candidate_id, submission_id, field_code, value
       from candidate_responses
       where submission_id = $1
       order by field_code`,
      [submissionId],
    );
    const documents = await this.pool.query(
      `select document_id, candidate_id, document_type, source_channel,
        original_name, storage_reference, received_at, status, reviewed_at, reviewed_by
       from documents
       where candidate_id = $1
       order by received_at desc`,
      [submission.rows[0].candidate_id],
    );
    const issues = await this.pool.query(
      `select normalization_issue_id, submission_id, candidate_id, field_code,
        code, severity, message, created_at, review_status, review_note, reviewed_at, reviewed_by
       from normalization_issues
       where submission_id = $1
       order by created_at desc`,
      [submissionId],
    );
    const eligibility = await this.pool.query(
      `select eligibility_assessment_id, candidate_id, submission_id, assessment_scope,
        rule_version, status, check_results, assessed_at, assessed_by,
        manual_status, manual_note, reviewed_at, reviewed_by
       from eligibility_assessments
       where submission_id = $1
       order by assessed_at desc
       limit 1`,
      [submissionId],
    );
    const criterionEvaluations = await this.pool.query(
      `select criterion_evaluation_id, candidate_id, submission_id, criterion_id,
        criterion_label, weight_percent, score, status, evidence_summary,
        evaluator_note, evaluated_at, evaluated_by
       from criterion_evaluations
       where submission_id = $1
       order by criterion_id`,
      [submissionId],
    );
    const evaluationResult = await this.pool.query(
      `select evaluation_result_id, candidate_id, submission_id, status,
        completed_criteria, total_criteria, total_score, rule_version,
        calculation_method, validation_status, validation_note, validated_at,
        validated_by, calculated_at, calculated_by, notes
       from evaluation_results
       where submission_id = $1
       order by calculated_at desc
       limit 1`,
      [submissionId],
    );
    const auditEvents = await this.pool.query(
      `select audit_event_id, action, entity_type, entity_id, occurred_at,
        source_channel, actor, reason
       from audit_events
       where entity_id = any($1)
       order by occurred_at desc
       limit 100`,
      [[
        submissionId,
        ...documents.rows.map(document => document.document_id),
        ...issues.rows.map(issue => issue.normalization_issue_id),
        ...eligibility.rows.map(item => item.eligibility_assessment_id),
        ...criterionEvaluations.rows.map(item => item.criterion_evaluation_id),
        ...evaluationResult.rows.map(item => item.evaluation_result_id),
      ]],
    );

    return {
      submission: submission.rows[0],
      candidate: candidate.rows[0] || {},
      responses: responses.rows,
      documents: documents.rows,
      issues: issues.rows,
      eligibility_assessment: eligibility.rows[0] || null,
      criterion_evaluations: criterionEvaluations.rows,
      evaluation_result: evaluationResult.rows[0] || null,
      audit_events: auditEvents.rows,
    };
  }

  async getSubmission(submissionId) {
    const result = await this.pool.query(
      `select submission_id, candidate_id, source_channel, source_reference,
        received_at, normalization_status, created_at, updated_at
       from submissions
       where submission_id = $1`,
      [submissionId],
    );
    return result.rows[0] || null;
  }

  async listCriterionEvaluations(submissionId) {
    const result = await this.pool.query(
      `select criterion_evaluation_id, candidate_id, submission_id, criterion_id,
        criterion_label, weight_percent, score, status, evidence_summary,
        evaluator_note, evaluated_at, evaluated_by
       from criterion_evaluations
       where submission_id = $1
       order by criterion_id`,
      [submissionId],
    );
    return result.rows;
  }

  async saveCriterionEvaluation(evaluation, result, { actor, reason } = {}) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(
        `select criterion_evaluation_id, candidate_id, submission_id, criterion_id,
          status, score, evaluated_at, evaluated_by
         from criterion_evaluations
         where criterion_evaluation_id = $1
         for update`,
        [evaluation.criterion_evaluation_id],
      );
      const saved = await client.query(
        `insert into criterion_evaluations (
          criterion_evaluation_id, candidate_id, submission_id, criterion_id,
          criterion_label, weight_percent, score, status, evidence_summary,
          evaluator_note, evaluated_at, evaluated_by
        ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
        on conflict (criterion_evaluation_id) do update set
          criterion_label = excluded.criterion_label,
          weight_percent = excluded.weight_percent,
          score = excluded.score,
          status = excluded.status,
          evidence_summary = excluded.evidence_summary,
          evaluator_note = excluded.evaluator_note,
          evaluated_at = excluded.evaluated_at,
          evaluated_by = excluded.evaluated_by
        returning criterion_evaluation_id, candidate_id, submission_id, criterion_id,
          criterion_label, weight_percent, score, status, evidence_summary,
          evaluator_note, evaluated_at, evaluated_by`,
        [
          evaluation.criterion_evaluation_id,
          evaluation.candidate_id,
          evaluation.submission_id,
          evaluation.criterion_id,
          evaluation.criterion_label,
          evaluation.weight_percent,
          evaluation.score,
          evaluation.status,
          evaluation.evidence_summary,
          evaluation.evaluator_note,
          evaluation.evaluated_at,
          evaluation.evaluated_by,
        ],
      );
      const savedResult = await client.query(
        `insert into evaluation_results (
          evaluation_result_id, candidate_id, submission_id, status,
          completed_criteria, total_criteria, total_score, rule_version,
          calculation_method, validation_status, validation_note, validated_at,
          validated_by, calculated_at, calculated_by, notes
        ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
        on conflict (evaluation_result_id) do update set
          status = excluded.status,
          completed_criteria = excluded.completed_criteria,
          total_criteria = excluded.total_criteria,
          total_score = excluded.total_score,
          rule_version = excluded.rule_version,
          calculation_method = excluded.calculation_method,
          validation_status = excluded.validation_status,
          validation_note = excluded.validation_note,
          validated_at = excluded.validated_at,
          validated_by = excluded.validated_by,
          calculated_at = excluded.calculated_at,
          calculated_by = excluded.calculated_by,
          notes = excluded.notes
        returning evaluation_result_id, candidate_id, submission_id, status,
          completed_criteria, total_criteria, total_score, rule_version,
          calculation_method, validation_status, validation_note, validated_at,
          validated_by, calculated_at, calculated_by, notes`,
        [
          result.evaluation_result_id,
          result.candidate_id,
          result.submission_id,
          result.status,
          result.completed_criteria,
          result.total_criteria,
          result.total_score,
          result.rule_version || '',
          result.calculation_method || '',
          result.validation_status || 'PENDING_TECHNICAL_VALIDATION',
          result.validation_note || '',
          result.validated_at || null,
          result.validated_by || '',
          result.calculated_at,
          result.calculated_by,
          result.notes,
        ],
      );

      await insertAuditEvent(client, {
        action: 'CRITERION_EVALUATION_UPDATED',
        entityType: 'CriterionEvaluation',
        entityId: saved.rows[0].criterion_evaluation_id,
        actor,
        previousValue: current.rows[0] ? sanitizeCriterionEvaluationAuditValue(current.rows[0]) : null,
        newValue: sanitizeCriterionEvaluationAuditValue(saved.rows[0]),
        reason,
      });
      await insertAuditEvent(client, {
        action: 'EVALUATION_RESULT_UPDATED',
        entityType: 'EvaluationResult',
        entityId: savedResult.rows[0].evaluation_result_id,
        actor,
        previousValue: null,
        newValue: sanitizeEvaluationResultAuditValue(savedResult.rows[0]),
        reason: 'Operational evaluation summary refreshed.',
      });

      await client.query('COMMIT');
      return {
        criterion_evaluation: saved.rows[0],
        evaluation_result: savedResult.rows[0],
      };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async updateEvaluationValidation(evaluationResultId, { status, note, actor, reason }) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(
        `select evaluation_result_id, candidate_id, submission_id, status,
          completed_criteria, total_criteria, total_score, rule_version,
          calculation_method, validation_status, validation_note, validated_at,
          validated_by, calculated_at, calculated_by, notes
         from evaluation_results
         where evaluation_result_id = $1
         for update`,
        [evaluationResultId],
      );
      if (current.rowCount === 0) {
        const error = new Error('Evaluation result not found.');
        error.statusCode = 404;
        error.code = 'NOT_FOUND';
        throw error;
      }
      const validatedAt = new Date().toISOString();
      const updated = await client.query(
        `update evaluation_results
         set validation_status = $2,
           validation_note = $3,
           validated_at = $4,
           validated_by = $5
         where evaluation_result_id = $1
         returning evaluation_result_id, candidate_id, submission_id, status,
           completed_criteria, total_criteria, total_score, rule_version,
           calculation_method, validation_status, validation_note, validated_at,
           validated_by, calculated_at, calculated_by, notes`,
        [evaluationResultId, status, String(note || ''), validatedAt, actor],
      );
      await insertAuditEvent(client, {
        action: 'EVALUATION_TECHNICAL_VALIDATION_UPDATED',
        entityType: 'EvaluationResult',
        entityId: updated.rows[0].evaluation_result_id,
        actor,
        previousValue: sanitizeEvaluationResultAuditValue(current.rows[0]),
        newValue: sanitizeEvaluationResultAuditValue(updated.rows[0]),
        reason,
      });
      await client.query('COMMIT');
      return updated.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async listProposalEntries() {
    const result = await this.pool.query(
      `select proposal_entry_id, candidate_id, submission_id, evaluation_result_id,
        proposal_status, proposal_note, proposed_at, proposed_by, updated_at, updated_by
       from proposal_entries
       order by updated_at desc`,
    );
    return result.rows;
  }

  async upsertProposalEntry(entry, { actor, reason } = {}) {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(
        `select proposal_entry_id, candidate_id, submission_id, evaluation_result_id,
          proposal_status, proposal_note, proposed_at, proposed_by, updated_at, updated_by
         from proposal_entries
         where proposal_entry_id = $1
         for update`,
        [entry.proposal_entry_id],
      );
      const saved = await client.query(
        `insert into proposal_entries (
          proposal_entry_id, candidate_id, submission_id, evaluation_result_id,
          proposal_status, proposal_note, proposed_at, proposed_by, updated_at, updated_by
        ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
        on conflict (proposal_entry_id) do update set
          proposal_status = excluded.proposal_status,
          proposal_note = excluded.proposal_note,
          updated_at = excluded.updated_at,
          updated_by = excluded.updated_by
        returning proposal_entry_id, candidate_id, submission_id, evaluation_result_id,
          proposal_status, proposal_note, proposed_at, proposed_by, updated_at, updated_by`,
        [
          entry.proposal_entry_id,
          entry.candidate_id,
          entry.submission_id,
          entry.evaluation_result_id,
          entry.proposal_status,
          entry.proposal_note || '',
          entry.proposed_at,
          entry.proposed_by,
          entry.updated_at,
          entry.updated_by,
        ],
      );
      await insertAuditEvent(client, {
        action: 'PROPOSAL_ENTRY_UPDATED',
        entityType: 'ProposalEntry',
        entityId: saved.rows[0].proposal_entry_id,
        actor,
        previousValue: current.rows[0] ? sanitizeProposalEntryAuditValue(current.rows[0]) : null,
        newValue: sanitizeProposalEntryAuditValue(saved.rows[0]),
        reason,
      });
      await client.query('COMMIT');
      return saved.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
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
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(
        `select eligibility_assessment_id, candidate_id, submission_id, status,
          rule_version, assessed_at, assessed_by, manual_status, manual_note,
          reviewed_at, reviewed_by
         from eligibility_assessments
         where eligibility_assessment_id = $1
         for update`,
        [assessment.eligibility_assessment_id],
      );
      const previousValue = current.rows[0] ? sanitizeEligibilityAuditValue(current.rows[0]) : null;
      const saved = await client.query(
        `insert into eligibility_assessments (
          eligibility_assessment_id, candidate_id, submission_id, assessment_scope,
          rule_version, status, check_results, assessed_at, assessed_by,
          manual_status, manual_note, reviewed_at, reviewed_by
        ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
        on conflict (eligibility_assessment_id) do update set
          status = excluded.status,
          check_results = excluded.check_results,
          assessed_at = excluded.assessed_at,
          assessed_by = excluded.assessed_by,
          manual_status = '',
          manual_note = '',
          reviewed_at = null,
          reviewed_by = ''
        returning eligibility_assessment_id, candidate_id, submission_id, assessment_scope,
          rule_version, status, check_results, assessed_at, assessed_by,
          manual_status, manual_note, reviewed_at, reviewed_by`,
        [
          assessment.eligibility_assessment_id,
          assessment.candidate_id,
          assessment.submission_id,
          assessment.assessment_scope,
          assessment.rule_version,
          assessment.status,
          JSON.stringify(assessment.check_results),
          assessment.assessed_at,
          assessment.assessed_by,
          assessment.manual_status || '',
          assessment.manual_note || '',
          assessment.reviewed_at || null,
          assessment.reviewed_by || '',
        ],
      );

      await insertAuditEvent(client, {
        action: 'ELIGIBILITY_ASSESSED',
        entityType: 'EligibilityAssessment',
        entityId: saved.rows[0].eligibility_assessment_id,
        actor: actor || assessment.assessed_by,
        previousValue,
        newValue: sanitizeEligibilityAuditValue(saved.rows[0]),
        reason: reason || '',
      });

      await client.query('COMMIT');
      return saved.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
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

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(
        `select eligibility_assessment_id, candidate_id, submission_id, status,
          rule_version, assessed_at, assessed_by, manual_status, manual_note,
          reviewed_at, reviewed_by
         from eligibility_assessments
         where eligibility_assessment_id = $1
         for update`,
        [assessmentId],
      );
      if (current.rowCount === 0) {
        const error = new Error('Eligibility assessment not found.');
        error.statusCode = 404;
        error.code = 'NOT_FOUND';
        throw error;
      }

      const reviewedAt = new Date().toISOString();
      const updated = await client.query(
        `update eligibility_assessments
         set status = $2, manual_status = $2, manual_note = $3,
           reviewed_at = $4, reviewed_by = $5
         where eligibility_assessment_id = $1
         returning eligibility_assessment_id, candidate_id, submission_id, assessment_scope,
           rule_version, status, check_results, assessed_at, assessed_by,
           manual_status, manual_note, reviewed_at, reviewed_by`,
        [assessmentId, status, String(note || ''), reviewedAt, actor],
      );

      await insertAuditEvent(client, {
        action: 'ELIGIBILITY_REVIEW_UPDATED',
        entityType: 'EligibilityAssessment',
        entityId: assessmentId,
        actor,
        previousValue: sanitizeEligibilityAuditValue(current.rows[0]),
        newValue: sanitizeEligibilityAuditValue(updated.rows[0]),
        reason,
      });

      await client.query('COMMIT');
      return updated.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async recordDocumentOpen(documentId, { actor, reason }) {
    const current = await this.pool.query(
      `select document_id, candidate_id, document_type, status
       from documents where document_id = $1`,
      [documentId],
    );
    if (current.rowCount === 0) {
      const error = new Error('Document not found.');
      error.statusCode = 404;
      error.code = 'NOT_FOUND';
      throw error;
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      await insertAuditEvent(client, {
        action: 'DOCUMENT_OPENED',
        entityType: 'Document',
        entityId: documentId,
        actor,
        previousValue: null,
        newValue: sanitizeDocumentAuditValue(current.rows[0]),
        reason,
      });
      await client.query('COMMIT');
      return { status: 'ok' };
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async updateDocumentStatus(documentId, { status, actor, reason }) {
    const allowed = new Set(['RECEIVED', 'VALIDATED', 'REJECTED', 'NEEDS_REVIEW']);
    if (!allowed.has(status)) {
      const error = new Error('Invalid document status.');
      error.statusCode = 400;
      error.code = 'INVALID_DOCUMENT_STATUS';
      throw error;
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(
        `select document_id, candidate_id, document_type, status, reviewed_at, reviewed_by
         from documents where document_id = $1 for update`,
        [documentId],
      );
      if (current.rowCount === 0) {
        const error = new Error('Document not found.');
        error.statusCode = 404;
        error.code = 'NOT_FOUND';
        throw error;
      }

      const reviewedAt = new Date().toISOString();
      const updated = await client.query(
        `update documents
         set status = $2, reviewed_at = $3, reviewed_by = $4
         where document_id = $1
         returning document_id, candidate_id, document_type, source_channel,
           original_name, storage_reference, received_at, status, reviewed_at, reviewed_by`,
        [documentId, status, reviewedAt, actor],
      );

      await insertAuditEvent(client, {
        action: 'DOCUMENT_STATUS_UPDATED',
        entityType: 'Document',
        entityId: documentId,
        actor,
        previousValue: sanitizeDocumentAuditValue(current.rows[0]),
        newValue: sanitizeDocumentAuditValue(updated.rows[0]),
        reason,
      });

      await client.query('COMMIT');
      return updated.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async updateNormalizationIssueReview(issueId, { reviewStatus, reviewNote, actor, reason }) {
    const allowed = new Set(['OPEN', 'ACKNOWLEDGED', 'RESOLVED', 'NEEDS_SOURCE_REVIEW']);
    if (!allowed.has(reviewStatus)) {
      const error = new Error('Invalid issue review status.');
      error.statusCode = 400;
      error.code = 'INVALID_ISSUE_STATUS';
      throw error;
    }

    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const current = await client.query(
        `select normalization_issue_id, submission_id, candidate_id, field_code,
          code, severity, review_status, review_note, reviewed_at, reviewed_by
         from normalization_issues where normalization_issue_id = $1 for update`,
        [issueId],
      );
      if (current.rowCount === 0) {
        const error = new Error('Normalization issue not found.');
        error.statusCode = 404;
        error.code = 'NOT_FOUND';
        throw error;
      }

      const reviewedAt = new Date().toISOString();
      const updated = await client.query(
        `update normalization_issues
         set review_status = $2, review_note = $3, reviewed_at = $4, reviewed_by = $5
         where normalization_issue_id = $1
         returning normalization_issue_id, submission_id, candidate_id, field_code,
           code, severity, message, created_at, review_status, review_note, reviewed_at, reviewed_by`,
        [issueId, reviewStatus, String(reviewNote || ''), reviewedAt, actor],
      );

      await insertAuditEvent(client, {
        action: 'NORMALIZATION_ISSUE_REVIEW_UPDATED',
        entityType: 'NormalizationIssue',
        entityId: issueId,
        actor,
        previousValue: sanitizeIssueAuditValue(current.rows[0]),
        newValue: sanitizeIssueAuditValue(updated.rows[0]),
        reason,
      });

      await client.query('COMMIT');
      return updated.rows[0];
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }
}

async function replaceImportedSubmission(client, imported) {
  if (imported.candidate) {
    await client.query(
      `insert into candidates (
        candidate_id, first_name, second_name, first_surname, second_surname,
        identification_number, email, province, created_at, updated_at
      ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)
      on conflict (candidate_id) do update set
        first_name = excluded.first_name,
        second_name = excluded.second_name,
        first_surname = excluded.first_surname,
        second_surname = excluded.second_surname,
        identification_number = excluded.identification_number,
        email = excluded.email,
        province = excluded.province,
        updated_at = excluded.updated_at`,
      [
        imported.candidate.candidate_id,
        imported.candidate.first_name,
        imported.candidate.second_name,
        imported.candidate.first_surname,
        imported.candidate.second_surname,
        imported.candidate.identification_number,
        imported.candidate.email,
        imported.candidate.province,
        imported.candidate.created_at,
        imported.candidate.updated_at,
      ],
    );
  }

  await client.query(
    `update submissions
     set candidate_id = $2, received_at = $3, normalization_status = $4, updated_at = $5
     where submission_id = $1`,
    [
      imported.submission.submission_id,
      imported.submission.candidate_id,
      imported.submission.received_at,
      imported.submission.normalization_status,
      imported.submission.updated_at,
    ],
  );

  if (imported.raw) {
    await client.query(
      `insert into submission_raws (
        submission_raw_id, submission_id, source_channel, raw_payload,
        raw_hash, received_at
      ) values ($1,$2,$3,$4,$5,$6)
      on conflict (submission_raw_id) do nothing`,
      [
        imported.raw.submission_raw_id,
        imported.raw.submission_id,
        imported.raw.source_channel,
        JSON.stringify(imported.raw.raw_payload),
        imported.raw.raw_hash,
        imported.raw.received_at,
      ],
    );
  }

  await client.query(`delete from candidate_responses where submission_id = $1`, [imported.submission.submission_id]);
  for (const response of imported.responses || []) {
    await client.query(
      `insert into candidate_responses (
        candidate_response_id, candidate_id, submission_id, field_code, value
      ) values ($1,$2,$3,$4,$5)`,
      [
        response.candidate_response_id,
        response.candidate_id,
        response.submission_id,
        response.field_code,
        JSON.stringify(response.value),
      ],
    );
  }

  for (const document of imported.documents || []) {
    await client.query(
      `insert into documents (
        document_id, candidate_id, document_type, source_channel,
        original_name, storage_reference, received_at, status
      ) values ($1,$2,$3,$4,$5,$6,$7,$8)
      on conflict (document_id) do nothing`,
      [
        document.document_id,
        document.candidate_id,
        document.document_type,
        document.source_channel,
        document.original_name,
        document.storage_reference,
        document.received_at,
        document.status,
      ],
    );
  }

  await client.query(`delete from normalization_issues where submission_id = $1`, [imported.submission.submission_id]);
  for (const issue of imported.issues || []) {
    await client.query(
      `insert into normalization_issues (
        normalization_issue_id, submission_id, candidate_id, field_code,
        code, severity, message, created_at
      ) values ($1,$2,$3,$4,$5,$6,$7,$8)
      on conflict (normalization_issue_id) do nothing`,
      [
        issue.normalization_issue_id,
        issue.submission_id,
        issue.candidate_id,
        issue.field_code,
        issue.code,
        issue.severity,
        issue.message,
        issue.created_at,
      ],
    );
  }

  await insertAuditEvent(client, {
    action: 'SUBMISSION_REPROCESSED',
    entityType: 'Submission',
    entityId: imported.submission.submission_id,
    actor: 'API',
    previousValue: null,
    newValue: {
      candidate_id: imported.submission.candidate_id,
      normalization_status: imported.submission.normalization_status,
    },
    reason: 'Same source reference reprocessed with updated payload.',
  });
}

function rebindImportedSubmission(imported, submissionId) {
  const rawHash = imported.raw?.raw_hash || hash(JSON.stringify(imported.raw?.raw_payload || {}));
  return {
    ...imported,
    submission: {
      ...imported.submission,
      submission_id: submissionId,
    },
    raw: imported.raw ? {
      ...imported.raw,
      submission_raw_id: `raw_${hash(`raw|${submissionId}|${rawHash}`)}`,
      submission_id: submissionId,
    } : null,
    responses: (imported.responses || []).map(response => ({
      ...response,
      candidate_response_id: `resp_${hash(`response|${submissionId}|${response.field_code}`)}`,
      submission_id: submissionId,
    })),
    issues: (imported.issues || []).map(issue => ({
      ...issue,
      normalization_issue_id: `issue_${hash(`issue|${submissionId}|${issue.code}|${issue.field_code}|${issue.message}`)}`,
      submission_id: submissionId,
    })),
    auditEvents: imported.auditEvents || [],
  };
}

async function insertAuditEvent(client, event) {
  const occurredAt = new Date().toISOString();
  const auditEvent = {
    audit_event_id: `audit_${hash(`${event.action}|${event.entityType}|${event.entityId}|${occurredAt}`)}`,
    action: event.action,
    entity_type: event.entityType,
    entity_id: event.entityId,
    occurred_at: occurredAt,
    source_channel: 'ADMIN_UI',
    actor: event.actor || 'ADMIN',
    previous_value: event.previousValue || null,
    new_value: event.newValue || null,
    reason: event.reason || '',
  };

  await client.query(
    `insert into audit_events (
      audit_event_id, action, entity_type, entity_id, occurred_at,
      source_channel, actor, previous_value, new_value, reason
    ) values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      auditEvent.audit_event_id,
      auditEvent.action,
      auditEvent.entity_type,
      auditEvent.entity_id,
      auditEvent.occurred_at,
      auditEvent.source_channel,
      auditEvent.actor,
      auditEvent.previous_value ? JSON.stringify(auditEvent.previous_value) : null,
      auditEvent.new_value ? JSON.stringify(auditEvent.new_value) : null,
      auditEvent.reason,
    ],
  );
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
    review_status: issue.review_status,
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
    score: evaluation.score === null || evaluation.score === undefined ? null : Number(evaluation.score),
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
    total_score: result.total_score === null || result.total_score === undefined ? null : Number(result.total_score),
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

function sanitizeAdminUserAuditValue(user) {
  return {
    admin_user_id: user.admin_user_id,
    username: user.username,
    role: user.role,
    active: !!user.active,
    updated_at: user.updated_at || null,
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

function hash(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

function repositoryError(statusCode, code, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  error.code = code;
  return error;
}

function normalizeUsername(username) {
  return String(username || '').trim().toLowerCase();
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const iterations = 210000;
  const derived = crypto.pbkdf2Sync(String(password), salt, iterations, 32, 'sha256').toString('hex');
  return `pbkdf2_sha256$${iterations}$${salt}$${derived}`;
}

module.exports = {
  PostgresRepository,
};
