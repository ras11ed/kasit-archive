import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {processAndSaveFile} from '../src/process-and-save.js';
import {completeStoredReview} from '../src/accept-document-cli.js';
import {loadAcceptedDocument} from '../src/load-accepted-document.js';
import {forkReview} from '../src/revision.js';

test('a new review starts with approved edits, without changing the published version',async t=>{
  const root=await mkdtemp(join(tmpdir(),'archive-versions-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  const {saved}=await processAndSaveFile({
    documentId:'first',fileName:'demo.csv',data:Buffer.from('name,count\nfirstValue,2\n'),
  },{limits:{maxFileBytes:1e6,maxPages:5,maxImagePixels:1e6,
    docx:{maxImages:5,maxTotalImageBytes:1e6},
    xlsx:{maxSheets:5,maxRowsPerSheet:100,maxColumnsPerSheet:20,maxCells:1000}}},root);
  const request=JSON.parse(await readFile(saved.reviewRequestPath!,'utf8'));
  const unit=request.items[0].extractedFile;
  const original=await readFile(join(saved.outputDirectory,unit),'utf8');
  await writeFile(join(saved.outputDirectory,unit),original.replaceAll('firstValue','correctedValue'));
  const v1=await completeStoredReview(saved.outputDirectory,{reviewerName:'Doctor'});
  await assert.rejects(forkReview(v1.acceptedPath,'wrong','second',root));
  const next=await forkReview(v1.acceptedPath,'first','second',join(root,'second'));
  const edit=await readFile(join(next,unit),'utf8');
  assert.match(edit,/correctedValue/);
  await writeFile(join(next,unit),edit.replaceAll('correctedValue','newValue'));
  const v2=await completeStoredReview(next,{reviewerName:'Doctor'});
  assert.equal(v2.indexExport.input.documentId,'second');
  assert.match((await loadAcceptedDocument(v2.acceptedPath)).units[0].content,/newValue/);
  assert.match((await loadAcceptedDocument(v1.acceptedPath)).units[0].content,/correctedValue/);
});
