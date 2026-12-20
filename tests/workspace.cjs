// Run with npm test in frontend. Only synthetic data and an in-memory database.
const frontendRequire = require("node:module").createRequire(
  require("node:path").resolve("package.json"),
);
(function (require) {
  const { PGlite } = require("@electric-sql/pglite"),
    fs = require("fs"),
    ts = require("typescript"),
    assert = require("node:assert/strict"),
    { randomUUID } = require("crypto");
  const pg = new PGlite(),
    db = require("drizzle-orm/pglite").drizzle(pg);
  const actor = { id: randomUUID() },
    head = randomUUID(),
    doctor = actor.id,
    peer = randomUUID(),
    p = randomUUID(),
    doc = randomUUID();
  const baseHash = "a".repeat(64);
  const operation = {
    unitId: "x",
    version: null,
    baseHash,
    expectedDraftHash: baseHash,
    action: {
      kind: "cell",
      tableId: "x:table-1",
      rowNumber: 1,
      columnNumber: 1,
      text: "abc",
    },
  };
  const processed = [];
  let extraction;
  class AiServiceError extends Error {constructor(message,status){super(message);this.status=status}}
  db.batch=async queries=>{const result=[];for(const query of queries)result.push(await query);return result};
  const stub = {
    "next/server": { NextResponse: Response, connection: async () => {} },
    "@/lib/auth": { requireUser: async () => ({ user: actor }) },
    "@/lib/db": { db },
    "@/lib/storage/r2": { r2: { send: async () => {} } },
    "@/lib/processing": {
      readStoredFile:async()=>({data:Buffer.alloc(20)}),
      SUPPORTED_EXTENSIONS: [".pdf", ".png"],
      startProcessing: async (...args) => {
        processed.push(args[3]);
      },
    },
    "@/lib/ai-service": {
      aiConfigured: true, AiServiceError,
      aiService: async (path, options) => {
        if(path.endsWith("/review")&&!options&&extraction){
          if(extraction instanceof Error) throw extraction;
          return extraction;
        }
        if (path.endsWith("/tables"))
          return {
            content: options.json.action.text,
            draftHash: "b".repeat(64),
          };
        if (path.endsWith("/review") && !options)
          return {
            units: [
              {
                unitId: "x",
                editable: true,
                content: "new",
                draftHash: baseHash,
              },
            ],
          };
        if (path === "/ask")
          return {
            status: "answered",
            answer: "ok",
            sources: [{ documentId: options.json.documentIds[0] }],
          };
        if (path.endsWith("revision"))
          await pg.query(
            "update documents set status='pending_review' where id=$1",
            [path.split("/")[2]],
          );
      },
    },
  };
  function load(name) {
    let module = { exports: {} };
    new Function(
      "exports",
      "module",
      "require",
      ts.transpileModule(fs.readFileSync(name + ".ts", "utf8"), {
        compilerOptions: {
          target: ts.ScriptTarget.ES2022,
          module: ts.ModuleKind.CommonJS,
        },
      }).outputText,
    )(module.exports, module, (k) => stub[k] ?? require(k));
    return module.exports;
  }
  stub["@/lib/db/schema"] = load("lib/db/schema");
  stub["./db"] = { db };
  stub["./db/schema"] = stub["@/lib/db/schema"];
  stub["@/lib/access"] = load("lib/access");
  stub["@/lib/storage/approved"] = load("lib/storage/approved");
  stub["./access"] = stub["@/lib/access"];
  const {percent,readinessIntent}=load("lib/readiness");
  assert.equal(percent([]),"—");
  assert.equal(percent([{sources:[1,2]},{sources:[]}]),"50%");
  assert.equal(readinessIntent("يا فِكر ما مدى جاهزية الكلية للاعتماد الأكاديمي؟"),"report");
  assert.equal(readinessIntent("شو الأدلة الناقصة؟"),"missing");
  assert.equal(readinessIntent("Show missing evidence"),"missing");
  assert.equal(readinessIntent("عدد الطلاب"),null);
  const {suggestions,academicYear,filenameYear}=stub["./upload-suggestions"]=load("lib/upload-suggestions");
  for (const value of ["2024-2025", "2025-2024", " ٢٠٢٤ / ٢٠٢٥ ", "۲۰۲۵–۲۰۲۴", "\u200f2025-2024"]) {
    assert.equal(academicYear(value),"2024-2025");
  }
  assert.equal(academicYear(""),"");
  for (const value of ["2024", "2025-2025", "2023-2025", "test"]) assert.equal(academicYear(value),null);
  assert.equal(filenameYear("أعداد طلبة الكلية 2025-2024.pdf"),"2024-2025");
  assert.equal(filenameYear("2023-2024 vs 2024-2025.pdf"),"");
  assert.equal(suggestions("قرار التسكين.pdf").type, "قرار تسكين مؤهل");
  assert.equal(
    suggestions("قرار تعديل نسب الادماج.pdf").type,
    "قرار تعديل نسب الإدماج",
  );
  assert.equal(
    suggestions("اعتماد الرؤية والرسالة.pdf").type,
    "اعتماد الرؤية والرسالة والقيم والغايات",
  );
  assert.deepEqual(
    suggestions(
      "أسماء الخبراء المنوي استضافتهم بكلية الملك عبدالله الثاني.pdf",
    ),
    { type: "استضافة خبراء", year: "", term: "" },
  );
  assert.deepEqual(suggestions("أعداد طلبة الكلية 2024-2025.pdf"), {
    type: "إحصاءات الطلبة",
    year: "",
    term: "",
  });
  assert.equal(suggestions("خطة الفصل الثاني 2024-2025.pdf").term, "2");
  stub["@/lib/extraction"]=load("lib/extraction");
  stub["./extraction"]=stub["@/lib/extraction"];
  stub["@/lib/ocr-recovery"]=load("lib/ocr-recovery");
  stub["@/lib/file-info"] = load("lib/file-info");
  const route = (n) => load("app/api/" + n + "/route");
  async function call(
    name,
    data,
    expected = 200,
    id = doc,
    query = "",
    method = "POST",
  ) {
    const req = new Request(
      "http://localhost/api/" + name + query,
      data
        ? {
            method,
            body: data instanceof FormData ? data : JSON.stringify(data),
          }
        : {},
    );
    const resp = await route(name)[req.method](req, {
      params: Promise.resolve({ id }),
    });
    const value = await resp.json();
    assert.equal(
      resp.status,
      expected,
      name + ": " + JSON.stringify(value).slice(0, 80),
    );
    return value;
  }
  (async () => {
    for (const f of fs
      .readdirSync("drizzle")
      .filter((x) => x.endsWith(".sql"))
      .sort())
      await pg.exec(fs.readFileSync("drizzle/" + f, "utf8"));
    await pg.exec(fs.readFileSync("../tests/archive.sql", "utf8"));
    await pg.exec(fs.readFileSync("../tests/purge.sql", "utf8"));
    for (const id of [head, doctor, peer])
      await pg.query(
        "insert into users(id,auth0_id,email,name) values($1,$2,$3,'User')",
        [id, id, id],
      );
    await pg.query(
      "insert into departments(id,name,code)values($1,'Dept','IT')",
      [p],
    );
    await pg.query(
      "insert into academic_programs(id,department_id,name,degree_level)values($1,$1,'AI','bachelor')",
      [p],
    );
    for (const id of [head, doctor, peer])
      await pg.query(
        "insert into user_programs(user_id,program_id,role)values($1,$2,$3)",
        [id, p, id === head ? "department_head" : "authorized_doctor"],
      );
    await pg.query(
      "insert into documents(id,file_name,file_type,file_size,storage_path,status,uploaded_by)values($1,'one.pdf','application/pdf',20,'a','pending_review',$2)",
      [doc, doctor],
    );
    await pg.query(
      "insert into document_programs(document_id,program_id)values($1,$2)",
      [doc, p],
    );
    const D = "documents/[id]",
      R = D + "/review",
      V = D + "/versions",
      chat = "ai/chat",
      A = "archive";
    const processRoute=D+"/process";
    const ocr={recover:true,pdfMode:"all_pages"};
    const page=(n,content)=>({unitId:"page"+n,reference:{pageNumber:n},editable:true,content,draftHash:baseHash});
    extraction={units:[page(1,""),page(2," \u200f ")]};
    assert.deepEqual(await call(R,null,200,doc,"?summary=1"),{blank:2,total:2,canRecover:true});
    await call(R,{version:null,units:[]},422);
    await call(processRoute,{recover:true,pdfMode:"native_only"},409);
    actor.id=peer;
    await call(processRoute,ocr,404);
    actor.id=doctor;
    await pg.query("insert into review_drafts(document_id,user_id,edits) values($1,$2,$3)",[doc,head,JSON.stringify({page1:"protected"})]);
    assert.equal((await call(R)).canRecover,false);
    await call(processRoute,ocr,409);
    await pg.query("delete from review_drafts where document_id=$1",[doc]);
    await call(processRoute,ocr,202);
    assert.equal(processed.at(-1),"all_pages");
    await call(processRoute,ocr,409);
    await pg.query("update documents set status='pending_review' where id=$1",[doc]);
    extraction={units:[page(1,"٠"),page(2,"")]};
    await call(R,{version:null,units:[]},422);
    const mixed=(await call(R)).replaceKey;
    assert.equal(mixed.length,64);
    extraction={units:[page(1,"footer only"),page(2,"2/2")]};
    await call(processRoute,{...ocr,replaceKey:mixed},409);
    await call(processRoute,ocr,409);
    const fresh=(await call(R,null,200,doc,"?summary=1")).replaceKey;
    await call(processRoute,{...ocr,replaceKey:fresh},202);
    assert.equal(processed.at(-1),"all_pages");
    await pg.query("update documents set status='pending_review' where id=$1",[doc]);
    extraction=new AiServiceError("No extraction result for this document.",404);
    assert.equal((await call(R)).missing,true);
    await call(processRoute,ocr,202);
    await pg.query("update documents set status='failed' where id=$1",[doc]);
    await call(processRoute,{pdfMode:"native_only"},202);
    assert.equal(processed.at(-1),"native_only");
    await pg.query("update documents set status='pending_review' where id=$1",[doc]);
    extraction=null;
    await call(processRoute,ocr,409);
    const savedDraft = await call(R, operation, 200, doc, "", "PATCH");
    assert.equal((await call(R)).edits.x, "abc");
    await call(R, operation, 409, doc, "", "PATCH");
    await call(R, { version: null, units: [] }, 409);
    await call(
      R,
      {
        version: savedDraft.version,
        units: [{ unitId: "x", baseHash, content: "different" }],
      },
      409,
    );
    actor.id = peer;
    await call(R, { x: "hidden" }, 403, doc, "", "PATCH");
    await call(D, null, 404);
    await call(R, { units: [] }, 404);
    actor.id = doctor;
    assert.equal(
      (await call("documents", null, 200, doc, "?view=review")).documents[0]
        .canReview,
      true,
    );
    await call(
      R,
      {
        version: savedDraft.version,
        units: [{ unitId: "x", baseHash, content: "abc" }],
      },
      202,
    );
    await call(R, operation, 409, doc, "", "PATCH");
    await pg.query("update documents set status='indexed' where id=$1", [doc]);
    assert.equal((await call(D)).document.published, true);
    await call(processRoute,ocr,409);
    assert.equal(
      (await pg.query("select count(*)::int n from review_drafts")).rows[0].n,
      0,
    );
    const fd = new FormData();
    fd.append("mode", "text");
    const picker = () => call("documents", null, 200, doc, "?status=indexed&view=picker");
    const v = (await call(V, fd, 201)).id;
    const original = (await picker()).documents;
    assert.deepEqual(original.map(row => row.id), [doc]);
    assert.deepEqual(Object.keys(original[0]).sort(), ["fileName","id","status"]);
    await call(V, fd, 409);
    assert.equal(
      (await call(chat, { message: "test" })).sources[0].documentId,
      doc,
    );
    await call(
      R,
      { version: null, units: [{ unitId: "x", content: "new", baseHash }] },
      202,
      v,
    );
    await pg.query("update documents set status='indexed' where id=$1", [v]);
    assert.deepEqual((await picker()).documents.map(row => row.id), [v]);
    assert.equal(
      (await call(chat, { message: "test" })).sources[0].documentId,
      v,
    );
    assert.equal(
      (await call(chat, { message: "test", documentId: doc })).sources.length,
      0,
    );
    assert.equal((await call(D)).document.versions.length, 2);
    await call(chat, { message: "test", save: true });
    const saved = "ai/saved";
    const savedId = (await call(saved)).list[0].id;
    await call(saved, { id: savedId, action: "up" });
    actor.id = peer;
    assert.deepEqual((await call(saved)).list, []);
    actor.id = doctor;
    await pg.exec(
      "create table rag_chunks(document_id uuid,chunk_index int,content text)",
    );
    await pg.query(
      "insert into rag_chunks values($1,1,'assigned to committee')",
      [v],
    );
    assert.deepEqual(
      (await call("insights", null, 200, doc, "?q=assigned")).ids,
      [v],
    );
    const action = {
      documentId: v,
      programs: [{ id: p, step: 0 }],
      action: "withdraw",
      reason: "duplicate",
    };
    await call(A, action, 409);
    actor.id = head;
    await pg.query("update documents set status='indexing',reviewed_at=now()-interval '30 minutes' where id=$1",[v]);
    assert.equal((await call(D,null,200,v)).document.indexDelayed,true);
    await pg.query("update documents set status='indexed',reviewed_at=now() where id=$1",[v]);
    const criterion={action:"create",program:p,year:"2026-2027",term:"1",title:"خطة",standard:"البرامج",due:"2026-10-01",assignee:doctor,notes:"بند تجريبي"};
    const quality=()=>call("quality");
    const item=(await call("quality",criterion)).id;
    await call("quality",criterion,409);
    await call("quality",{...criterion,title:"Bad",year:"2026-2029"},400);
    const link={action:"link",id:item,documentId:v,seq:1};
    await call("quality",{...link,documentId:doc},409);
    actor.id=doctor;
    await call("quality",link,409);
    await call("quality",{...criterion,title:"New"},409);
    assert.equal((await quality()).people.length,0);
    actor.id=head;
    await call("quality",link);
    await call("quality",link,409);
    assert.equal((await quality()).items[0].sources[0].id,v);
    await call(A, { ...action, reason: "  " }, 400);
    await call(A, action);
    await call(A, action, 409);
    assert.equal((await call(A)).items.length, 1);
    assert.equal((await quality()).items[0].sources.length,0);
    actor.id = doctor;
    assert.equal((await call(saved)).list[0].answer, null);
    assert.deepEqual(
      (await call("insights", null, 200, doc, "?q=assigned")).ids,
      [],
    );
    await call(D, null, 404);
    await call(D, null, 404, v);
    assert.equal((await call("documents")).documents.length, 0);
    assert.equal((await call(chat, { message: "test" })).sources.length, 0);
    actor.id = head;
    await call(A, {
      documentId: v,
      programs: [{ id: p, step: 1 }],
      action: "restore",
    });
    actor.id = peer;
    assert.equal((await call("documents")).documents[0].id, v);
    await call(V, fd, 409, v);
    actor.id = head;
    assert.equal((await call(A)).history.length, 2);
    assert.equal((await quality()).items[0].sources.length,1);
    await call("quality",{...link,action:"unlink",seq:2});
    await call("quality",{...criterion,action:"edit",id:item,title:"edit",seq:3});
    assert.equal((await quality()).items[0].title,"edit");
    await call("quality",{action:"retire",id:item,seq:4});
    assert.equal((await quality()).items.length,0);
    actor.id = doctor;
    const file = new FormData();
    file.append(
      "file",
      new File(["new"], "v3.pdf", { type: "application/pdf" }),
    );
    file.set("pdfMode", "all_pages");
    const third = (await call(V, file, 201, v)).id;
    assert.equal((await call(D, null, 200, third)).document.versions.length, 3);
    assert.equal(
      (await call(chat, { message: "test" })).sources[0].documentId,
      v,
    );
    assert.equal(processed.at(-1), "all_pages");
    file.delete("pdfMode");
    file.append("programId", p);
    file.set("file", new File(["unique"], "exam.pdf"));
    file.set("year", "2025-2024");
    const uploadedYear = (await call("documents/upload", file, 201)).document.id;
    assert.equal((await pg.query("select metadata->>'year' as year from documents where id=$1",[uploadedYear])).rows[0].year,"2024-2025");
    file.set("year", "2026-2027");
    await call("documents/upload", file, 409);
    assert.equal(processed.at(-1), undefined);
    for (const mode of ["missing_text", "native_only", "all_pages"]) {
      file.set("pdfMode", mode);
      file.set("file", new File([mode], "test.PDF"));
      await call("documents/upload", file, 201);
      assert.equal(processed.at(-1), mode);
    }
    file.set("pdfMode", "bad");
    await call("documents/upload", file, 400);
    file.set("file", new File(["image"], "test.png"));
    await call("documents/upload", file, 201);
    assert.equal(processed.at(-1), undefined);
    file.set("year", "2026-2030");
    assert.equal((await call("documents/upload", file, 400)).field,"year");
    await pg.query(
      "update assistant_usage set requests=15,window_start=date_trunc('minute',now()) where user_id=$1",
      [doctor],
    );
    await call(chat, { message: "test" }, 429);
    // PGlite lacks Neon's batch helper. Exercise both insert statements in order.

    const second=randomUUID(), inactive=randomUUID();
    await pg.query("insert into departments(id,name,code)values($1,'Dept2','IT2')",[second]);
    await pg.query("insert into academic_programs(id,department_id,name,degree_level,is_active)values($1,$1,'CS','bachelor',true),($2,$1,'Old','bachelor',false)",[second,inactive]);
    const invite={email:"all@example.org",role:"authorized_doctor",departmentId:"all",programId:null};
    await call("admin/users",{...invite,programId:p},400);
    assert.equal((await call("admin/users",invite,201)).count,2);
    const addAll=()=>call("admin/users/[id]/programs",{programId:"all",role:invite.role},200,head,"","PUT");
    assert.equal((await addAll()).count,1);
    assert.equal((await addAll()).count,0);
    assert.equal((await pg.query("select role from user_programs where user_id=$1 and program_id=$2",[head,p])).rows[0].role,"department_head");
    // Ordinary accounts can approve only their own submissions and only while
    // still authorized for every active destination, even if the form was open.
    const upload="documents/upload", shared=new FormData();
    shared.set("file",new File(["shared-author-test"],"shared.pdf"));
    shared.set("programId",second);
    await call(upload,shared,403);
    shared.delete("programId");
    shared.set("departmentId","all");
    await call(upload,shared,403);
    shared.set("departmentId","mine");
    shared.append("expectedProgramId",p);
    shared.append("expectedProgramId",second);
    await call(upload,shared,409);
    await pg.query("insert into user_programs(user_id,program_id,role) values($1,$2,'authorized_doctor')",[doctor,second]);
    const submission=(await call(upload,shared,201)).document;
    assert.deepEqual(submission.programIds.sort(),[p,second].sort());
    const own=submission.id;
    await pg.query("update documents set status='pending_review' where id=$1",[own]);
    const queue=async()=>(await call("documents",null,200,own,"?view=review")).documents;
    const approval={version:null,units:[{unitId:"x",baseHash,content:"new"}]};
    assert.equal((await queue()).find(x=>x.id===own).isMine,true);
    actor.id=peer;
    assert.ok(!(await queue()).some(d=>d.id===own));
    await call(R,approval,404,own);
    actor.id=head;
    assert.ok(!(await queue()).some(d=>d.id===own));
    await call(R,approval,403,own);
    actor.id=doctor;
    await pg.query("update departments set is_active=false where id=$1",[second]);
    await call(R,approval,403,own);
    assert.ok(!(await queue()).some(d=>d.id===own));
    await pg.query("update departments set is_active=true where id=$1",[second]);
    await pg.query("delete from user_programs where user_id=$1 and program_id=$2",[doctor,second]);
    await call(R,approval,403,own);
    await pg.query("insert into user_programs(user_id,program_id,role) values($1,$2,'authorized_doctor')",[doctor,second]);
    await call(R,approval,202,own);
    await call(R,approval,409,own);
    const record=(await pg.query("select status,reviewed_by from documents where id=$1",[own])).rows[0];
    assert.equal(record.reviewed_by,doctor);
    assert.equal(record.status,"indexing");
    assert.ok(!(await queue()).some(d=>d.id===own));
    actor.id=peer;
    await call(D,null,404,own);
    extraction=new AiServiceError("No extraction result for this document.",404);
    let reads=0;
    const content=JSON.stringify({rows:[{rowNumber:1,cells:[{columnNumber:1,text:"عدد"}]}]});
    const sourceHash=(await pg.query("select content_hash from documents where id=$1",[own])).rows[0].content_hash;
    const snapshot={schemaVersion:1,status:"accepted",documentId:own,source:{sha256:sourceHash},
      units:[{unitId:"csv",reference:{kind:"csv_table"},contentFormat:"structured_cells",content,
        acceptedContentHash:require("crypto").createHash("sha256").update(content).digest("hex")}]};
    stub["@/lib/storage/r2"].r2.send=async command=>{
      reads++;
      assert.equal(command.input.Key,`fikr-results/v1/${own}.json.gz`);
      const bytes=require("zlib").gzipSync(JSON.stringify([["accepted-1.json",Buffer.from(JSON.stringify(snapshot)).toString("base64")]]));
      return {ContentLength:bytes.length,Body:{transformToByteArray:async()=>bytes}};
    };
    await call(R,null,404,own);
    assert.equal(reads,0);
    await pg.query("update documents set status='indexed' where id=$1",[own]);
    const recovered=await call(R,null,200,own);
    assert.equal(recovered.units[0].content,content);
    assert.equal(recovered.units[0].editable,false);
    snapshot.documentId=doc;
    await call(R,null,503,own);
    snapshot.documentId=own;
    snapshot.units[0].content="tampered";
    await call(R,null,503,own);
    extraction=undefined;
    stub["@/lib/storage/r2"].r2.send=async()=>{};
    assert.equal((await call(D,null,200,own)).document.published,true);
    assert.equal((await call(D,null,200,own)).document.canReview,false);
    await call(R,approval,403,own);
    // Cancel a pending upload, never a published copy or another user's work.
    const cancel = (id, expected, version=null) =>
      call(R, {cancelUpload:true,version}, expected, id, "", "DELETE");
    actor.id=doctor;
    await cancel(own,409);
    const fork=(await call(V,fd,201,own)).id;
    await pg.query("update documents set status='pending_review' where id=$1",[fork]);
    actor.id=peer;
    await cancel(fork,409);
    actor.id=doctor;
    await pg.query("insert into review_drafts(document_id,user_id,edits) values($1,$2,$3)",[fork,head,'{"unit":"protected"}']);
    await cancel(fork,409);
    await pg.query("delete from review_drafts where document_id=$1",[fork]);
    await cancel(fork,200);
    await cancel(fork,409);
    assert.equal((await pg.query("select storage_key from archive_cleanup where document_id=$1",[fork])).rows[0].storage_key,null);
    assert.equal((await call(D,null,200,own)).document.published,true);
    const cancelTarget=randomUUID();
    await pg.query("insert into documents(id,file_name,file_type,file_size,storage_path,status,uploaded_by) values($1,'cancel.pdf','application/pdf',20,'documents/cancel.pdf','processing',$2)",[cancelTarget,doctor]);
    await pg.query("insert into document_programs(document_id,program_id) values($1,$2),($1,$3)",[cancelTarget,p,second]);
    await cancel(cancelTarget,409);
    await pg.query("update documents set status='pending_review' where id=$1",[cancelTarget]);
    const cancelDraft=(await pg.query("insert into review_drafts(document_id,user_id,edits) values($1,$2,$3) returning updated_at::text as version",[cancelTarget,doctor,'{"unit":"edited"}'])).rows[0];
    await cancel(cancelTarget,409);
    await cancel(cancelTarget,200,cancelDraft.version);
    assert.ok(!(await queue()).some(item=>item.id===cancelTarget));
    assert.equal((await pg.query("select storage_key from archive_cleanup where document_id=$1",[cancelTarget])).rows[0].storage_key,"documents/cancel.pdf");
    assert.equal((await pg.query("select * from review_drafts where document_id=$1",[cancelTarget])).rows.length,0);
    console.log("Archive API tests passed");
    await pg.close();
  })().catch((e) => {
    console.log(
      e.message.slice(0, 650),
      e.cause?.message,
      e.stack?.split("\n").slice(-3),
    );
    process.exitCode = 1;
  });
})(frontendRequire);
