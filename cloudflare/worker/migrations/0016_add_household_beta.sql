-- 限定βは追加schemaのみで準備し、既存家計と旧認証の値を保持する。
ALTER TABLE households ADD COLUMN status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','suspended'));
ALTER TABLE households ADD COLUMN access_epoch INTEGER NOT NULL DEFAULT 0 CHECK(typeof(access_epoch)='integer' AND access_epoch>=0);
ALTER TABLE households ADD COLUMN beta_single_member INTEGER NOT NULL DEFAULT 0 CHECK(beta_single_member IN (0,1));
ALTER TABLE users ADD COLUMN display_name TEXT CHECK(display_name IS NULL OR length(trim(display_name)) BETWEEN 1 AND 60);
ALTER TABLE household_memberships ADD COLUMN role TEXT NOT NULL DEFAULT 'member' CHECK(role IN ('member','admin'));

-- 重複所属がある場合は移行を中止し、既存所属を勝手に削除しない。
CREATE UNIQUE INDEX idx_memberships_one_active_household ON household_memberships(user_id) WHERE revoked_at IS NULL;
CREATE TRIGGER beta_member_limit BEFORE INSERT ON household_memberships
WHEN NEW.revoked_at IS NULL AND EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND beta_single_member=1)
 AND EXISTS(SELECT 1 FROM household_memberships WHERE household_id=NEW.household_id AND revoked_at IS NULL)
BEGIN SELECT RAISE(ABORT,'BETA_MEMBER_LIMIT'); END;
CREATE TRIGGER beta_member_limit_update BEFORE UPDATE ON household_memberships
WHEN NEW.revoked_at IS NULL AND EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND beta_single_member=1)
 AND EXISTS(SELECT 1 FROM household_memberships WHERE household_id=NEW.household_id AND revoked_at IS NULL AND id<>NEW.id)
BEGIN SELECT RAISE(ABORT,'BETA_MEMBER_LIMIT'); END;

CREATE TABLE household_enrollment_permits (
 id TEXT NOT NULL PRIMARY KEY, project_id TEXT NOT NULL, uid TEXT NOT NULL,
 status TEXT NOT NULL DEFAULT 'approved' CHECK(status IN ('approved','consuming','consumed','revoked','expired')),
 user_id TEXT NOT NULL UNIQUE, household_id TEXT NOT NULL UNIQUE,
 approved_by TEXT NOT NULL CHECK(length(trim(approved_by))>0), confirmation_ref TEXT NOT NULL CHECK(length(trim(confirmation_ref))>0),
 created_at TEXT NOT NULL, expires_at TEXT NOT NULL CHECK(julianday(expires_at)>julianday(created_at)),
 claim_id TEXT, consumed_at TEXT
);
CREATE TABLE household_enrollment_tickets (
 id TEXT NOT NULL PRIMARY KEY, permit_id TEXT NOT NULL REFERENCES household_enrollment_permits(id),
 secret_hash TEXT NOT NULL UNIQUE CHECK(length(secret_hash)=64),
 auth_time INTEGER NOT NULL, issued_at INTEGER NOT NULL,
 created_at TEXT NOT NULL, expires_at TEXT NOT NULL CHECK(julianday(expires_at)>julianday(created_at))
);
CREATE TABLE household_beta_consents (
 household_id TEXT NOT NULL REFERENCES households(id), user_id TEXT NOT NULL REFERENCES users(id),
 terms_version TEXT NOT NULL CHECK(length(trim(terms_version)) BETWEEN 1 AND 100), accepted_at TEXT NOT NULL,
 PRIMARY KEY(household_id,user_id)
);
CREATE TABLE household_admin_events (
 id TEXT NOT NULL PRIMARY KEY, household_id TEXT REFERENCES households(id),
 action TEXT NOT NULL, actor TEXT NOT NULL CHECK(length(trim(actor))>0), reason TEXT NOT NULL CHECK(length(trim(reason))>0),
 created_at TEXT NOT NULL
);
CREATE TRIGGER household_admin_events_immutable_update BEFORE UPDATE ON household_admin_events BEGIN SELECT RAISE(ABORT,'AUDIT_IMMUTABLE'); END;
CREATE TRIGGER household_admin_events_immutable_delete BEFORE DELETE ON household_admin_events BEGIN SELECT RAISE(ABORT,'AUDIT_IMMUTABLE'); END;
CREATE TRIGGER household_epoch_monotonic BEFORE UPDATE ON households
WHEN NEW.access_epoch<OLD.access_epoch OR (NEW.status<>OLD.status AND NEW.access_epoch<>OLD.access_epoch+1)
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_EPOCH_INVALID'); END;
CREATE TRIGGER household_suspend AFTER UPDATE OF status ON households WHEN NEW.status='suspended' AND OLD.status<>NEW.status
BEGIN
 DELETE FROM sessions WHERE household_id=NEW.id;
 UPDATE ai_execution_guard SET run_token=NULL,run_expires_at=NULL WHERE household_id=NEW.id;
 UPDATE ai_diagnoses SET run_token=NULL,run_expires_at=NULL WHERE household_id=NEW.id;
END;
CREATE TRIGGER beta_active_incomes_insert BEFORE INSERT ON incomes
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_incomes_update BEFORE UPDATE ON incomes
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_incomes_delete BEFORE DELETE ON incomes
WHEN EXISTS(SELECT 1 FROM households WHERE id=OLD.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_expenses_insert BEFORE INSERT ON expenses
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_expenses_update BEFORE UPDATE ON expenses
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_expenses_delete BEFORE DELETE ON expenses
WHEN EXISTS(SELECT 1 FROM households WHERE id=OLD.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_carryovers_insert BEFORE INSERT ON carryovers
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_carryovers_update BEFORE UPDATE ON carryovers
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_carryovers_delete BEFORE DELETE ON carryovers
WHEN EXISTS(SELECT 1 FROM households WHERE id=OLD.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_payment_operations_insert BEFORE INSERT ON payment_operations
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_payment_operations_update BEFORE UPDATE ON payment_operations
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_payment_operations_delete BEFORE DELETE ON payment_operations
WHEN EXISTS(SELECT 1 FROM households WHERE id=OLD.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_payment_records_insert BEFORE INSERT ON payment_records
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_payment_records_update BEFORE UPDATE ON payment_records
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_payment_records_delete BEFORE DELETE ON payment_records
WHEN EXISTS(SELECT 1 FROM households WHERE id=OLD.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_payment_voids_insert BEFORE INSERT ON payment_voids
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_payment_voids_update BEFORE UPDATE ON payment_voids
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_payment_voids_delete BEFORE DELETE ON payment_voids
WHEN EXISTS(SELECT 1 FROM households WHERE id=OLD.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_month_payment_revisions_insert BEFORE INSERT ON month_payment_revisions
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_month_payment_revisions_update BEFORE UPDATE ON month_payment_revisions
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_month_payment_revisions_delete BEFORE DELETE ON month_payment_revisions
WHEN EXISTS(SELECT 1 FROM households WHERE id=OLD.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_sessions_insert BEFORE INSERT ON sessions
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_sessions_update BEFORE UPDATE ON sessions
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_passkey_credentials_insert BEFORE INSERT ON passkey_credentials
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_passkey_credentials_update BEFORE UPDATE ON passkey_credentials
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_passkey_credentials_delete BEFORE DELETE ON passkey_credentials
WHEN EXISTS(SELECT 1 FROM households WHERE id=OLD.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_webauthn_challenges_insert BEFORE INSERT ON webauthn_challenges
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_webauthn_challenges_update BEFORE UPDATE ON webauthn_challenges
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
-- 停止時のlease解放は許可し、診断本文の保存だけを拒否する。
CREATE TRIGGER beta_active_diagnosis_insert BEFORE INSERT ON ai_diagnoses
WHEN EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;
CREATE TRIGGER beta_active_diagnosis_result BEFORE UPDATE ON ai_diagnoses
WHEN (NEW.result_json IS NOT OLD.result_json OR NEW.input_hash IS NOT OLD.input_hash)
 AND EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id AND status='suspended')
BEGIN SELECT RAISE(ABORT,'HOUSEHOLD_SUSPENDED'); END;

-- 運営操作は監査行のINSERTと同じstatementで確定させる。
CREATE TRIGGER household_lifecycle_event BEFORE INSERT ON household_admin_events
WHEN NEW.action IN ('suspend','resume')
BEGIN
 SELECT (CASE WHEN NOT EXISTS(SELECT 1 FROM households WHERE id=NEW.household_id) THEN RAISE(ABORT,'HOUSEHOLD_REQUIRED') END);
 UPDATE households SET status=(CASE WHEN NEW.action='suspend' THEN 'suspended' ELSE 'active' END),access_epoch=access_epoch+1
 WHERE id=NEW.household_id AND status<>(CASE WHEN NEW.action='suspend' THEN 'suspended' ELSE 'active' END);
END;
CREATE TRIGGER household_permit_approved AFTER INSERT ON household_enrollment_permits
BEGIN INSERT INTO household_admin_events(id,action,actor,reason,created_at) VALUES(NEW.id,'enrollment_approved',NEW.approved_by,NEW.confirmation_ref,NEW.created_at); END;
CREATE TRIGGER household_permit_immutable BEFORE UPDATE ON household_enrollment_permits
WHEN NEW.id IS NOT OLD.id OR NEW.project_id IS NOT OLD.project_id OR NEW.uid IS NOT OLD.uid
 OR NEW.user_id IS NOT OLD.user_id OR NEW.household_id IS NOT OLD.household_id
 OR NEW.approved_by IS NOT OLD.approved_by OR NEW.confirmation_ref IS NOT OLD.confirmation_ref
 OR NEW.created_at IS NOT OLD.created_at OR NEW.expires_at IS NOT OLD.expires_at
 OR (OLD.status='approved' AND NEW.status NOT IN ('consuming','revoked','expired'))
 OR (OLD.status='consuming' AND NEW.status<>'consumed') OR OLD.status IN ('consumed','revoked','expired')
BEGIN SELECT RAISE(ABORT,'ENROLLMENT_STATE_INVALID'); END;
CREATE TRIGGER household_permit_no_delete BEFORE DELETE ON household_enrollment_permits BEGIN SELECT RAISE(ABORT,'ENROLLMENT_IMMUTABLE'); END;
CREATE TRIGGER household_ticket_immutable BEFORE UPDATE ON household_enrollment_tickets BEGIN SELECT RAISE(ABORT,'TICKET_IMMUTABLE'); END;
CREATE TRIGGER household_permit_revoke AFTER INSERT ON household_admin_events WHEN NEW.action='enrollment_revoked'
BEGIN
 UPDATE household_enrollment_permits SET status='revoked' WHERE id=substr(NEW.id,8) AND status='approved';
 SELECT (CASE WHEN changes()<>1 THEN RAISE(ABORT,'ENROLLMENT_REVOKE_INVALID') END);
END;

CREATE UNIQUE INDEX beta_one_live_permit ON household_enrollment_permits(project_id,uid) WHERE status IN ('approved','consuming','consumed');
CREATE TRIGGER beta_expire_permit BEFORE INSERT ON household_enrollment_permits
BEGIN UPDATE household_enrollment_permits SET status='expired' WHERE project_id=NEW.project_id AND uid=NEW.uid AND status='approved' AND julianday(expires_at)<=julianday('now'); END;
-- 同じ主体へ既存家計移行と新規世帯作成を同時に承認しない。
CREATE TRIGGER beta_no_legacy_approval BEFORE UPDATE OF status ON firebase_migration_requests
WHEN NEW.status='approved' AND EXISTS(SELECT 1 FROM household_enrollment_permits WHERE project_id=NEW.project_id AND uid=NEW.uid AND status IN ('approved','consuming','consumed') AND (status='consumed' OR julianday(expires_at)>julianday('now')))
BEGIN SELECT RAISE(ABORT,'ENROLLMENT_ALREADY_APPROVED'); END;
CREATE TRIGGER beta_no_enrollment_approval BEFORE INSERT ON household_enrollment_permits
WHEN EXISTS(SELECT 1 FROM firebase_migration_requests WHERE project_id=NEW.project_id AND uid=NEW.uid AND status IN ('approved','consuming') AND julianday(expires_at)>julianday('now') AND julianday(approval_expires_at)>julianday('now'))
BEGIN SELECT RAISE(ABORT,'MIGRATION_ALREADY_APPROVED'); END;
