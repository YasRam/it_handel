const AdmZip = require('adm-zip');
const { badRequest } = require('./http');

const MAX_ENTRIES = 1000;
const MAX_UNPACKED = 300 * 1024 * 1024;

/**
 * Opens a maps package (.zip with data.json + images) entirely in memory.
 * Nothing is extracted to disk, so entry names cannot escape a folder (no zip-slip);
 * the entry count and unpacked size are capped against zip bombs.
 */
function openPackage(buffer) {
  let zip;
  try {
    zip = new AdmZip(buffer);
  } catch {
    throw badRequest('The file is not a valid .zip package');
  }
  const entries = zip.getEntries().filter((e) => !e.isDirectory);
  if (entries.length > MAX_ENTRIES) throw badRequest('The package has too many files');
  const total = entries.reduce((sum, e) => sum + (e.header.size || 0), 0);
  if (total > MAX_UNPACKED) throw badRequest('The package is too large when unpacked');

  // The package may have a top folder (e.g. floor-maps/data.json): find data.json and use its folder as root.
  const dataEntry = entries
    .filter((e) => /(^|\/)data\.json$/.test(e.entryName))
    .sort((a, b) => a.entryName.length - b.entryName.length)[0];
  if (!dataEntry) throw badRequest('data.json not found in the package');
  const root = dataEntry.entryName.slice(0, -'data.json'.length);
  let data;
  try {
    data = JSON.parse(dataEntry.getData().toString('utf8'));
  } catch {
    throw badRequest('data.json is not valid JSON');
  }
  const byName = new Map(entries.map((e) => [e.entryName, e]));
  const read = (relative) => {
    const entry = byName.get(root + String(relative).replace(/^\.?\//, ''));
    return entry ? entry.getData() : null;
  };
  return { data, read };
}

module.exports = { openPackage };
