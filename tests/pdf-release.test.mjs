import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { _electron as electron, expect } from '@playwright/test';
import { makePDF } from './fixture.mjs';

test('packaged app searches and previews PDF content', {timeout:90000}, async t => {
  const directory=await fs.mkdtemp(path.resolve('.test-data/pdf-release-')); const folder=path.join(directory,'files'); await fs.mkdir(folder);
  const file=path.join(folder,'lecture.pdf'); await makePDF(file,['A curious reservoir stores blue water.']);
  await fs.writeFile(path.join(directory,'settings.json'),JSON.stringify({roots:[folder],shortcut:'Control+Alt+F',closeOnBlur:false}));
  const executablePath=process.env.POWER_SEARCH_EXECUTABLE || undefined;
  const app=await electron.launch({args:executablePath?[]:['.'],executablePath,env:{...process.env,POWER_SEARCH_TEST_DATA:directory}});t.after(()=>app.close());
  const page=await app.firstWindow(); await page.locator('#query').fill('curious reservoir');
  await expect(page.locator('.result-title')).toHaveText('lecture.pdf',{timeout:30000});
  const preview=await page.evaluate(file => window.power.invoke('preview',{path:file,page:1}),file);
  assert.match(preview.dataURL,/^data:image\/png;base64,/); assert.equal(preview.page,1);
});
