-- Only opaque storage keys survive the transaction until the worker confirms removal.
CREATE TABLE IF NOT EXISTS archive_cleanup (
  document_id uuid PRIMARY KEY,
  storage_key text,
  queued_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE OR REPLACE FUNCTION purge_archive(actor uuid, target uuid, withdrawal uuid, confirmation text)
RETURNS integer LANGUAGE plpgsql SECURITY INVOKER AS $$
DECLARE
  series uuid;
  ids uuid[];
BEGIN
  IF NOT EXISTS (SELECT FROM users WHERE id=actor AND is_active AND global_role='system_admin') THEN
    RETURN 0;
  END IF;
  -- Serialize against both new versions and concurrent restores. No network I/O under lock.
  LOCK TABLE documents, archive_events IN SHARE ROW EXCLUSIVE MODE;
  SELECT archive_id INTO series FROM documents WHERE id=target AND file_name=confirmation;
  IF series IS NULL OR NOT EXISTS (
    SELECT FROM archive_scope(actor) WHERE document_id=target AND withdrawn AND event_id=withdrawal
  ) THEN RETURN 0; END IF;
  SELECT array_agg(id) INTO ids FROM documents WHERE archive_id=series;
  IF EXISTS (SELECT FROM documents WHERE archive_id=series AND status IN ('uploaded','processing','indexing'))
    OR EXISTS (SELECT FROM archive_scope(actor) WHERE document_id=ANY(ids) AND NOT withdrawn)
    OR EXISTS (SELECT FROM documents d WHERE d.archive_id=series AND NOT EXISTS
      (SELECT FROM document_programs p WHERE p.document_id=d.id))
  THEN RETURN 0; END IF;

  INSERT INTO archive_cleanup(document_id,storage_key)
    SELECT d.id, CASE WHEN NOT EXISTS (
      SELECT FROM documents other WHERE other.storage_path=d.storage_path AND other.archive_id<>series
    ) THEN d.storage_path END FROM documents d WHERE d.archive_id=series;
  DELETE FROM workspace_links WHERE document_id=ANY(ids);
  DELETE FROM archive_events WHERE archive_id=series;
  DELETE FROM assistant_turns t WHERE EXISTS (
    SELECT FROM jsonb_array_elements(t.citations) c WHERE (c->>'documentId')::uuid=ANY(ids)
  );
  -- Cascades to chunks, analytics, drafts, workspace events and program associations.
  DELETE FROM rag_documents WHERE id=ANY(ids);
  DELETE FROM documents WHERE archive_id=series;
  RETURN cardinality(ids);
END $$;
