BEGIN;
CREATE TABLE rag_documents(id uuid primary key);
CREATE TABLE rag_chunks(document_id uuid references rag_documents(id) on delete cascade);
CREATE TABLE analytics_records(document_id uuid references rag_documents(id) on delete cascade);
DO $test$
DECLARE
  a uuid:=gen_random_uuid(); h uuid:=gen_random_uuid(); p uuid:=gen_random_uuid(); q uuid:=gen_random_uuid();
  d uuid:=gen_random_uuid(); v uuid:=gen_random_uuid(); e uuid:=gen_random_uuid();
BEGIN
  INSERT INTO users(id,auth0_id,email,name,global_role) VALUES(a,a,a,'Admin','system_admin'),(h,h,h,'Head','user');
  INSERT INTO departments(id,name,code) VALUES(p,'Test','TT');
  INSERT INTO academic_programs(id,department_id,name,degree_level) VALUES(p,p,'A','bachelor'),(q,p,'B','bachelor');
  INSERT INTO user_programs(user_id,program_id,role) VALUES(h,p,'department_head'),(h,q,'department_head');
  INSERT INTO documents(id,archive_id,revision,file_name,file_type,file_size,storage_path,status,uploaded_by)
    VALUES(d,d,1,'test.pdf','application/pdf',10,'documents/test.pdf','pending_review',a),
          (v,d,2,'test.pdf','application/pdf',10,'documents/test.pdf','indexing',a);
  INSERT INTO document_programs(document_id,program_id) VALUES(d,p),(v,p),(d,q),(v,q);
  INSERT INTO archive_events(id,archive_id,document_id,program_id,actor_id,withdrawn,reason,step)
    VALUES(e,d,d,p,h,true,'test',1);
  UPDATE documents SET status='pending_review' WHERE id=v;
  ASSERT purge_archive(a,d,e,'test.pdf')=0,'shared';
  INSERT INTO archive_events(archive_id,document_id,program_id,actor_id,withdrawn,reason,step)
    VALUES(d,d,q,h,true,'test',1);
  ASSERT purge_archive(h,d,e,'test.pdf')=0,'head';
  ASSERT purge_archive(a,d,e,'wrong.pdf')=0,'wrong name';
  ASSERT purge_archive(a,d,gen_random_uuid(),'test.pdf')=0,'stale';
  UPDATE documents SET status='indexing' WHERE id=v;
  ASSERT purge_archive(a,d,e,'test.pdf')=0,'indexing';
  UPDATE documents SET status='pending_review' WHERE id=v;
  INSERT INTO rag_documents VALUES(d);
  INSERT INTO rag_chunks VALUES(d);
  INSERT INTO analytics_records VALUES(d);
  INSERT INTO assistant_turns(user_id,question,answer,citations) VALUES(a,'q','a',jsonb_build_array(jsonb_build_object('documentId',d)));
  INSERT INTO review_drafts(user_id,document_id,edits) VALUES(a,v,'{}');
  ASSERT purge_archive(a,d,e,'test.pdf')=2,'two revisions';
  ASSERT (SELECT count(*) FROM archive_cleanup)=2;
  ASSERT NOT EXISTS(SELECT FROM documents WHERE archive_id=d);
  ASSERT NOT EXISTS(SELECT FROM assistant_turns WHERE user_id=a);
  ASSERT NOT EXISTS(SELECT FROM review_drafts WHERE document_id=v);
  ASSERT NOT EXISTS(SELECT FROM analytics_records);
  ASSERT NOT EXISTS(SELECT FROM rag_chunks);
  ASSERT NOT EXISTS(SELECT FROM archive_events WHERE archive_id=d);
END $test$;
ROLLBACK;
