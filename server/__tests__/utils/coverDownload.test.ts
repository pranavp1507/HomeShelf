import nock from 'nock';
import fs from 'fs';
import path from 'path';
import { downloadCover } from '../../src/utils/coverDownload';
import { uploadsDir } from '../../src/utils/fileUpload';

afterEach(() => nock.cleanAll());

it('saves an image using the extension from its content-type, not the URL', async () => {
  nock('https://img.test').get('/a.html').reply(200, Buffer.from([0x89, 0x50]), { 'Content-Type': 'image/png' });
  const p = await downloadCover('https://img.test/a.html');
  expect(p).toMatch(/^\/uploads\/[0-9a-f-]+\.png$/);
  const file = path.join(uploadsDir, path.basename(p));
  expect(fs.existsSync(file)).toBe(true);
  fs.rmSync(file);
});

it('rejects non-image responses', async () => {
  nock('https://img.test').get('/x.js').reply(200, 'alert(1)', { 'Content-Type': 'application/javascript' });
  await expect(downloadCover('https://img.test/x.js')).rejects.toThrow(/Not an image/);
});

it('rejects non-http URLs', async () => {
  await expect(downloadCover('file:///etc/passwd')).rejects.toThrow(/http/);
});
