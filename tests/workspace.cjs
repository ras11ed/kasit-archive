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
  const stub = {
    "next/server": { NextResponse: Response, connection: async () => {} },
    "@/lib/auth": { requireUser: async () => ({ user: actor }) },
    "@/lib/db": { db },
    "@/lib/storage/r2": { r2: { send: async () => {} } },
    "@/lib/processing": {
      SUPPORTED_EXTENSIONS: [".pdf", ".png"],
      startProcessing: async (...args) => {
        processed.push(args[3]);
      },
    },
    "@/lib/ai-service": {
      aiConfigured: true,
      aiService: async (path, options) => {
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
  stub["./access"] = stub["@/lib/access"];
  stub["@/lib/workspace"] = load("lib/workspace");
  const { placement, courseFollowUp, supportingEvidence } = load(
    "lib/quality-templates",
  );
  assert.deepEqual(
    placement.map((x) => x.items.length),
    [3, 6, 5, 4, 6],
  );
  assert.equal(new Set(placement.flatMap((x) => x.items)).size, 24);
  assert.equal(courseFollowUp.items.length, 2);
  assert.equal(supportingEvidence.length, 4);
  const { suggestions } = stub["@/lib/workspace"];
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
  stub["@/lib/workspace-db"] = load("lib/workspace-db");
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
    const create = {
      action: "create",
      title: "Course",
      program: p,
      kind: "course",
      description: "",
      term: "1",
      year: "2026-2027",
      assignee: null,
      due: null,
      target: null,
      actual: null,
      parent: null,
      checklist: ["plan", "exam"],
    };
    await call("workspace", { ...create, kind: "standard" }, 409);
    const item = (await call("workspace", create)).id;
    assert.equal((await call("workspace")).items.length, 3);
    const link = { action: "link", id: item, documentId: doc };
    await call("workspace", link, 409);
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
    const task = (
      await call("workspace", {
        ...create,
        kind: "task",
        title: "Check evidence",
        checklist: [],
      })
    ).id;
    const state = { action: "state", id: task, seq: 1, state: "done" };
    await call("workspace", state);
    await call("workspace", state, 409);
    actor.id = peer;
    await call("workspace", { ...state, seq: 2 }, 409);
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
    await call("workspace", link);
    assert.equal(
      (await call("workspace")).items.find((x) => x.id === item).links[0],
      doc,
    );
    assert.equal(
      (await pg.query("select count(*)::int n from review_drafts")).rows[0].n,
      0,
    );
    const fd = new FormData();
    fd.append("mode", "text");
    const v = (await call(V, fd, 201)).id;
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
    assert.equal(
      (await call(chat, { message: "test" })).sources[0].documentId,
      v,
    );
    assert.equal(
      (await call(chat, { message: "test", documentId: doc })).sources.length,
      0,
    );
    assert.equal((await call(D)).document.versions.length, 2);
    assert.equal(
      (await call("workspace")).items.find((x) => x.id === item).links.length,
      0,
    );
    await call("workspace", { ...link, documentId: v });
    await call(chat, { message: "test", save: true });
    assert.match(
      (await call(chat, { message: "Missing evidence?" })).reply,
      /0\/2/,
    );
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
    await call(A, { ...action, reason: "  " }, 400);
    await call(A, action);
    await call(A, action, 409);
    assert.equal((await call(A)).items.length, 1);
    actor.id = doctor;
    assert.equal((await call(saved)).list[0].answer, null);
    assert.deepEqual(
      (await call("insights", null, 200, doc, "?q=assigned")).ids,
      [],
    );
    assert.equal(
      (await call("workspace")).items.find((x) => x.id === item).links.length,
      0,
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
    file.set("year", "2026-2027");
    await call("documents/upload", file, 201);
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
    await call("documents/upload", file, 400);
    await pg.query(
      "update assistant_usage set requests=15,window_start=date_trunc('minute',now()) where user_id=$1",
      [doctor],
    );
    await call(chat, { message: "test" }, 429);
    console.log("Archive and workspace API tests passed");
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
