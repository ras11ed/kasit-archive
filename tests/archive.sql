-- Run in an isolated PostgreSQL database after the migrations.
BEGIN;
DO $test$
DECLARE
  author uuid := gen_random_uuid(); colleague uuid := gen_random_uuid();
  head uuid := gen_random_uuid(); other_reader uuid := gen_random_uuid();
  admin uuid := gen_random_uuid(); p uuid := gen_random_uuid(); q uuid := gen_random_uuid();
  original uuid := gen_random_uuid(); draft uuid := gen_random_uuid(); series uuid := gen_random_uuid();
BEGIN
  INSERT INTO users(id,auth0_id,email,name,global_role)
    SELECT x,x::text,x::text||'@example.invalid','Test',
      (CASE WHEN x=admin THEN 'system_admin' ELSE 'user' END)::global_role
    FROM unnest(array[author,colleague,head,other_reader,admin]) x;
  INSERT INTO departments(id,name,code) VALUES (p,'First',left(p::text,8)),(q,'Second',left(q::text,8));
  INSERT INTO academic_programs(id,name,department_id,degree_level) VALUES
    (p,'Test P',p,'bachelor'),(q,'Test Q',q,'bachelor');
  INSERT INTO user_programs(user_id,program_id,role) VALUES
    (author,p,'authorized_doctor'),(author,q,'authorized_doctor'),
    (colleague,p,'authorized_doctor'),(other_reader,q,'authorized_doctor'),(head,p,'department_head');
  INSERT INTO documents(id,archive_id,revision,file_name,file_type,file_size,storage_path,status,uploaded_by)
    VALUES (original,series,1,'A.pdf','application/pdf',1,'first','pending_review',author);
  INSERT INTO document_programs(document_id,program_id) VALUES (original,p),(original,q);
  ASSERT (SELECT bool_and(can_review AND NOT can_manage AND NOT published) FROM archive_scope(author) WHERE document_id=original);
  ASSERT NOT EXISTS (SELECT FROM archive_scope(colleague) WHERE document_id=original);
  ASSERT (SELECT can_manage AND NOT can_review FROM archive_scope(head) WHERE document_id=original);
  UPDATE documents SET status='indexed' WHERE id=original;
  ASSERT NOT EXISTS (SELECT FROM archive_scope(admin) WHERE document_id=original AND published);
  UPDATE documents SET reviewed_at=now(),reviewed_by=author WHERE id=original;
  ASSERT (SELECT published AND NOT can_review FROM archive_scope(colleague) WHERE document_id=original);
  INSERT INTO documents(id,archive_id,revision,file_name,file_type,file_size,storage_path,status,uploaded_by)
    VALUES (draft,series,2,'A.pdf','application/pdf',1,'second','pending_review',author);
  INSERT INTO document_programs(document_id,program_id) VALUES (draft,p),(draft,q);
  ASSERT (SELECT published FROM archive_scope(colleague) WHERE document_id=original);
  ASSERT NOT EXISTS (SELECT FROM archive_scope(author) WHERE document_id=original AND can_revise);
  UPDATE documents SET status='indexed',reviewed_by=author,reviewed_at=now() WHERE id=draft;
  ASSERT (SELECT NOT published FROM archive_scope(colleague) WHERE document_id=original);
  ASSERT (SELECT published FROM archive_scope(colleague) WHERE document_id=draft);
  INSERT INTO archive_events(archive_id,document_id,program_id,actor_id,withdrawn,reason,step)
    VALUES (series,draft,p,head,true,'Duplicate',1);
  ASSERT NOT EXISTS (SELECT FROM archive_scope(colleague) WHERE document_id IN (original,draft));
  ASSERT (SELECT published FROM archive_scope(other_reader) WHERE document_id=draft);
  ASSERT (SELECT withdrawn AND can_manage AND NOT published FROM archive_scope(head) WHERE document_id=draft);
  INSERT INTO archive_events(archive_id,document_id,program_id,actor_id,withdrawn,step)
    VALUES (series,draft,p,head,false,2);
  ASSERT (SELECT published AND event_step=2 FROM archive_scope(colleague) WHERE document_id=draft);
  ASSERT (SELECT count(*)=2 FROM archive_events WHERE archive_id=series);
  UPDATE users SET is_active=false WHERE id=colleague;
  ASSERT NOT EXISTS (SELECT FROM archive_scope(colleague));
END $test$;
ROLLBACK;
