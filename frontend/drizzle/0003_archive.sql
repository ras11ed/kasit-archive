-- Each uploaded file starts its own series. Existing IDs, reviews and indexes stay intact.
ALTER TABLE documents ADD COLUMN IF NOT EXISTS archive_id uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN IF NOT EXISTS revision integer NOT NULL DEFAULT 1 CHECK (revision > 0);
--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS archive_revision ON documents (archive_id, revision);
--> statement-breakpoint
-- One append-only chain per program. A concurrent action on the same predecessor loses.
CREATE TABLE IF NOT EXISTS archive_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  archive_id uuid NOT NULL,
  document_id uuid NOT NULL REFERENCES documents(id),
  program_id uuid NOT NULL REFERENCES academic_programs(id),
  actor_id uuid NOT NULL REFERENCES users(id),
  occurred_at timestamptz NOT NULL DEFAULT now(),
  withdrawn boolean NOT NULL,
  reason text,
  step integer NOT NULL CHECK (step > 0),
  CHECK ((withdrawn AND reason IS NOT NULL AND length(trim(reason)) BETWEEN 1 AND 500)
    OR (NOT withdrawn AND reason IS NULL)),
  CONSTRAINT archive_event_step UNIQUE(archive_id, program_id, step)
);
--> statement-breakpoint
-- One row per accessible destination. Callers must explicitly opt into trash.
CREATE OR REPLACE FUNCTION archive_scope(viewer uuid)
RETURNS TABLE(document_id uuid, program_id uuid, can_manage boolean, can_review boolean,
  can_revise boolean, published boolean, withdrawn boolean, event_step integer, event_id uuid)
LANGUAGE sql STABLE SECURITY INVOKER AS $$
  WITH versions AS (
    SELECT d.*,
      d.status = 'indexed' AND d.reviewed_at IS NOT NULL AND d.reviewed_by IS NOT NULL AS approved,
      max(d.revision) FILTER (WHERE d.status='indexed' AND d.reviewed_at IS NOT NULL
        AND d.reviewed_by IS NOT NULL) OVER w AS live,
      max(d.revision) OVER w AS newest,
      first_value(d.uploaded_by) OVER (PARTITION BY d.archive_id ORDER BY d.revision) AS owner_id
    FROM documents d WINDOW w AS (PARTITION BY d.archive_id)
  ), destinations AS (
    SELECT v.*, dp.program_id AS pid, ev.id AS eid, coalesce(ev.step, 0) AS seq,
      coalesce(ev.withdrawn,false) AS hidden,
      u.global_role='system_admin' OR up.id IS NOT NULL AS member,
      u.global_role='system_admin' OR coalesce(up.role='department_head',false) AS manager,
      u.id = v.uploaded_by AS uploader, u.id = v.owner_id AS owner
    FROM versions v JOIN document_programs dp ON dp.document_id=v.id
    JOIN users u ON u.id=viewer AND u.is_active
    LEFT JOIN user_programs up ON up.user_id=u.id AND up.program_id=dp.program_id
    LEFT JOIN LATERAL (
      SELECT e.* FROM archive_events e WHERE e.archive_id=v.archive_id AND e.program_id=dp.program_id
      ORDER BY e.step DESC LIMIT 1
    ) ev ON true
  ), rights AS (
    SELECT x.*, bool_and(x.member) OVER w AS full_access,
      bool_and(x.manager) OVER w AS full_manager
    FROM destinations x WINDOW w AS (PARTITION BY x.id)
  )
  SELECT r.id, r.pid, r.manager,
    r.full_manager OR (r.uploader AND r.full_access),
    (r.full_manager OR (r.owner AND r.full_access)) AND r.approved AND r.revision=r.newest,
    r.approved AND r.revision=r.live AND NOT r.hidden,
    r.hidden, r.seq, r.eid
  FROM rights r
  WHERE r.member AND (r.approved OR r.uploader OR r.manager) AND (NOT r.hidden OR r.manager)
$$;
