const fs = require('fs');
const path = require('path');
const config = require('../config');

/**
 * Where floor-map drawings are kept.
 *  - Supabase Storage (private bucket) when SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY are set.
 *    Free web hosts wipe their disk on every deploy, so production needs this.
 *  - A folder on disk (UPLOADS_DIR) otherwise: local development and tests.
 * Images are only ever served through the API (which checks map access), never by a public URL.
 */
const safeName = (name) => path.basename(String(name));

function diskStorage(dir) {
  const file = (name) => path.join(dir, safeName(name));
  return {
    kind: 'disk',
    async put(name, buffer, contentType) { // eslint-disable-line no-unused-vars
      await fs.promises.mkdir(dir, { recursive: true });
      await fs.promises.writeFile(file(name), buffer, { flag: 'wx' });
    },
    async get(name) {
      try {
        return await fs.promises.readFile(file(name));
      } catch (err) {
        if (err.code === 'ENOENT') return null;
        throw err;
      }
    },
    async remove(name) {
      await fs.promises.rm(file(name), { force: true });
    },
  };
}

function supabaseStorage(url, key, bucket) {
  const { createClient } = require('@supabase/supabase-js');
  const client = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
  let bucketReady = null;
  const ensureBucket = () => {
    bucketReady = bucketReady || (async () => {
      const { data } = await client.storage.getBucket(bucket);
      if (data) return;
      const { error } = await client.storage.createBucket(bucket, { public: false });
      if (error && !/already exists/i.test(error.message)) throw error;
    })().catch((err) => { bucketReady = null; throw err; });
    return bucketReady;
  };
  const files = () => client.storage.from(bucket);
  return {
    kind: 'supabase',
    async put(name, buffer, contentType) {
      await ensureBucket();
      const { error } = await files().upload(safeName(name), buffer, { contentType, upsert: false });
      if (error) throw new Error(`Storage upload failed: ${error.message}`);
    },
    async get(name) {
      await ensureBucket();
      const { data, error } = await files().download(safeName(name));
      if (error) {
        if (/not.?found|404/i.test(`${error.message} ${error.statusCode || ''}`)) return null;
        throw new Error(`Storage download failed: ${error.message}`);
      }
      return Buffer.from(await data.arrayBuffer());
    },
    async remove(name) {
      await ensureBucket();
      await files().remove([safeName(name)]);
    },
  };
}

const storage = config.supabaseUrl && config.supabaseServiceKey
  ? supabaseStorage(config.supabaseUrl, config.supabaseServiceKey, config.storageBucket)
  : diskStorage(config.uploadsDir);

module.exports = storage;
