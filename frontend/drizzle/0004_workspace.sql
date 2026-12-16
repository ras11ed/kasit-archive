-- All workspace data is scoped to a single program. Evidence points at a specific revision.
ALTER TABLE documents ADD COLUMN content_hash text, ADD COLUMN metadata jsonb NOT NULL DEFAULT '{}';
--> statement-breakpoint
CREATE INDEX document_content_hash ON documents (content_hash) WHERE content_hash IS NOT NULL;
--> statement-breakpoint
CREATE TABLE workspace_items (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), program_id uuid NOT NULL REFERENCES academic_programs(id),
 kind text NOT NULL CHECK(kind IN ('folder','standard','requirement','course','outcome','committee','task','decision','event')),
 title text NOT NULL CHECK(length(trim(title)) BETWEEN 1 AND 300),
 description text NOT NULL DEFAULT '', academic_year text NOT NULL, term text NOT NULL,
 parent_id uuid, assignee uuid REFERENCES users(id), due_date date,
 target numeric CHECK(target BETWEEN 0 AND 100), actual numeric CHECK(actual BETWEEN 0 AND 100),
 state text NOT NULL DEFAULT 'open' CHECK(state IN ('open','active','done')),
 created_by uuid NOT NULL REFERENCES users(id), updated_by uuid NOT NULL REFERENCES users(id),
 created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now(),
 seq int NOT NULL DEFAULT 1, retired boolean NOT NULL DEFAULT false,
 UNIQUE(id,program_id), FOREIGN KEY(parent_id,program_id) REFERENCES workspace_items(id,program_id)
);
--> statement-breakpoint
CREATE INDEX workspace_program ON workspace_items(program_id,academic_year,term);
--> statement-breakpoint
CREATE UNIQUE INDEX workspace_unique_title ON workspace_items(program_id,academic_year,term,kind,coalesce(parent_id,program_id),lower(trim(title))) WHERE NOT retired;
--> statement-breakpoint
CREATE TABLE workspace_links(
 item_id uuid NOT NULL, program_id uuid NOT NULL, document_id uuid NOT NULL,
 created_by uuid NOT NULL REFERENCES users(id), created_at timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(item_id,document_id),
 FOREIGN KEY(item_id,program_id) REFERENCES workspace_items(id,program_id),
 FOREIGN KEY(document_id,program_id) REFERENCES document_programs(document_id,program_id)
);
--> statement-breakpoint
CREATE TABLE workspace_events(
 id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY, program_id uuid NOT NULL REFERENCES academic_programs(id),
 actor uuid NOT NULL REFERENCES users(id), action text NOT NULL, item_id uuid REFERENCES workspace_items(id),
 document_id uuid REFERENCES documents(id) ON DELETE CASCADE, occurred_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX workspace_timeline ON workspace_events(program_id,occurred_at DESC);
--> statement-breakpoint
CREATE TABLE review_drafts(
 user_id uuid REFERENCES users(id),document_id uuid REFERENCES documents(id) ON DELETE CASCADE,
 edits jsonb NOT NULL,updated_at timestamptz NOT NULL DEFAULT now(),PRIMARY KEY(user_id,document_id)
);
--> statement-breakpoint
CREATE TABLE assistant_turns (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),user_id uuid NOT NULL REFERENCES users(id),
 question text NOT NULL,answer text NOT NULL, citations jsonb NOT NULL,
 feedback smallint CHECK(feedback IN (-1,1)),created_at timestamptz NOT NULL DEFAULT now()
);
--> statement-breakpoint
CREATE INDEX assistant_history ON assistant_turns(user_id,created_at DESC);
--> statement-breakpoint
CREATE TABLE assistant_usage(user_id uuid REFERENCES users(id),window_start timestamptz,requests integer NOT NULL,
 PRIMARY KEY(user_id));
--> statement-breakpoint
CREATE FUNCTION workspace_audit() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
 IF TG_TABLE_NAME='workspace_items' THEN
   INSERT INTO workspace_events(program_id,actor,action,item_id) VALUES(NEW.program_id,NEW.updated_by,
     CASE WHEN TG_OP='INSERT' THEN 'create' WHEN NEW.retired THEN 'retire' ELSE 'update' END,NEW.id);
 ELSIF TG_TABLE_NAME='workspace_links' THEN
   INSERT INTO workspace_events(program_id,actor,action,item_id,document_id)
     VALUES(NEW.program_id,NEW.created_by,'link',NEW.item_id,NEW.document_id);
 ELSIF TG_TABLE_NAME='document_programs' THEN
   INSERT INTO workspace_events(program_id,actor,action,document_id)
     SELECT NEW.program_id,d.uploaded_by,'upload',d.id FROM documents d WHERE d.id=NEW.document_id;
 ELSE
   DELETE FROM review_drafts WHERE document_id=NEW.id;
   INSERT INTO workspace_events(program_id,actor,action,document_id)
     SELECT p.program_id,NEW.reviewed_by,'approve',NEW.id FROM document_programs p WHERE p.document_id=NEW.id;
 END IF;
 RETURN NEW;
END $$;
--> statement-breakpoint
CREATE TRIGGER item_audit AFTER INSERT OR UPDATE ON workspace_items FOR EACH ROW EXECUTE FUNCTION workspace_audit();
--> statement-breakpoint
CREATE TRIGGER link_audit AFTER INSERT ON workspace_links FOR EACH ROW EXECUTE FUNCTION workspace_audit();
--> statement-breakpoint
CREATE TRIGGER approve_audit AFTER UPDATE OF reviewed_by ON documents FOR EACH ROW WHEN (OLD.reviewed_by IS NULL AND NEW.reviewed_by IS NOT NULL) EXECUTE FUNCTION workspace_audit();
--> statement-breakpoint
CREATE TRIGGER upload_audit AFTER INSERT ON document_programs FOR EACH ROW EXECUTE FUNCTION workspace_audit();
