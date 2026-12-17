function download(data: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}
export async function exportAnswer(
  name: string,
  rows: string[][],
  rtl: boolean,
) {
  const label = "KASIT Archive · " + new Date().toISOString().slice(0, 10);

  const { Document, Packer, Paragraph, TextRun } = await import("docx");
  const file = new Document({
    sections: [
      {
        children: [
          name,
          label,
          ...rows.map((row) => row.join("  |  ")),
        ].flatMap((r, i) =>
          r.split("\n").map(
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
