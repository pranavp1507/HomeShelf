import axios from 'axios';
import fs from 'fs';
import path from 'path';
import { v4 as uuidv4 } from 'uuid';
import { uploadsDir } from './fileUpload';

const IMAGE_EXT: Record<string, string> = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp',
};
const MAX_BYTES = 5 * 1024 * 1024;

// ponytail: no private-IP blocking; only admins reach this and they already control the host.
export async function downloadCover(url: string): Promise<string> {
  if (!/^https?:\/\//i.test(url)) throw new Error('Cover URL must be http(s)');
  const res = await axios.get<ArrayBuffer>(url, {
    responseType: 'arraybuffer', timeout: 10000, maxContentLength: MAX_BYTES, maxBodyLength: MAX_BYTES,
  });
  const type = String(res.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = IMAGE_EXT[type];
  if (!ext) throw new Error(`Not an image (content-type: ${type || 'none'})`);
  const name = `${uuidv4()}${ext}`;
  await fs.promises.writeFile(path.join(uploadsDir, name), Buffer.from(res.data));
  return `/uploads/${name}`;
}
