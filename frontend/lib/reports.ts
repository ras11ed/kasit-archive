export function download(data: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export async function exportRows(
  kind: "excel" | "word" | "pdf",
  name: string,
  rows: string[][],
  rtl: boolean,
) {
  const label = "KASIT Archive · " + new Date().toISOString().slice(0, 10);
  if (kind === "excel") {
    const { Workbook } = await import("exceljs");
    const w = new Workbook();
    const sheet = w.addWorksheet("KASIT", {
      views: [{ rightToLeft: rtl, state: "frozen", ySplit: 1 }],
    });
    sheet.addRows(rows);
    sheet.columns.forEach((c) => {
      c.width = 34;
      c.alignment = { wrapText: true, vertical: "top" };
    });
    sheet.getRow(1).font = { bold: true, color: { argb: "FFFFFFFF" } };
    sheet.getRow(1).fill = {
      type: "pattern",
      pattern: "solid",
      fgColor: { argb: "FF1849AE" },
    };
    download(
      await w.xlsx.writeBuffer(),
      name + ".xlsx",
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    );
    return;
  }
  if (kind === "word") {
    const { Document, Packer, Paragraph, TextRun } = await import("docx");
    const file = new Document({
      sections: [
        {
          children: [
            name,
            label,
            ...rows.map((row) => row.join("  |  ")),
          ].flatMap((r, i) =>
            r
              .split("\n")
              .map(
                (line) =>
                  new Paragraph({
                    bidirectional: rtl,
                    spacing: { after: 140 },
                    children: [
                      new TextRun({
                        text: line,
                        bold: i === 0 || i === 2,
                        rightToLeft: rtl,
                        size: i === 0 ? 34 : 23,
                      }),
                    ],
                  }),
              ),
          ),
        },
      ],
    });
    download(
      await Packer.toBlob(file),
      name + ".docx",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    );
    return;
  }
  const w = window.open("", "_blank");
  if (!w) throw Error("Allow print window");
  w.opener = null;
  const d = w.document;
  d.title = name;
  d.documentElement.dir = rtl ? "rtl" : "ltr";
  const style = d.createElement("style");
  style.textContent =
    "body{font:14px/1.8 Arial;margin:32px}h1{color:#1849ae}table{border-collapse:collapse;width:100%}td,th{border:1px solid #ddd;padding:8px;text-align:start;white-space:pre-wrap;overflow-wrap:anywhere}th{background:#edf4ff}tr{break-inside:avoid}";
  d.head.append(style);
  const h = d.createElement("h1");
  h.textContent = name;
  d.body.append(h, label);
  const table = d.createElement("table");
  d.body.append(table);
  rows.forEach((row, i) => {
    const tr = table.insertRow();
    for (const value of row) {
      const cell = d.createElement(i ? "td" : "th");
      cell.textContent = value;
      tr.append(cell);
    }
  });
  w.print();
}
export async function evidencePack(
  files: { id: string; name: string; size: number; revision: number }[],
  rows: string[][],
) {
  if (files.reduce((n, f) => n + f.size, 0) > 120 * 1024 * 1024)
    throw Error("120 MB maximum per export");
  const { default: Zip } = await import("jszip");
  const pack = new Zip();
  for (const file of files) {
    const r = await fetch("/api/documents/" + file.id + "/file", {
      cache: "no-store",
      redirect: "error",
    });
    if (!r.ok) throw Error("Document no longer available");
    pack.file(
      file.id +
        "-v" +
        file.revision +
        "-" +
        file.name.replace(/[\\/:*?"<>|]/g, "_"),
      await r.arrayBuffer(),
    );
  }
  pack.file("manifest.json", JSON.stringify({ files, rows }, null, 2));
  download(
    await pack.generateAsync({ type: "blob" }),
    "KASIT-evidence.zip",
    "application/zip",
  );
}
