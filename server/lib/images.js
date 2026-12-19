/** Image kinds the app accepts, by file extension key. */
const IMAGE_MIME = { png: 'image/png', jpg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' };

/**
 * Detects the real image type from its first bytes (the client-sent MIME type is not trusted).
 * Returns 'png' | 'jpg' | 'webp' | 'gif', or null when it is not one of those.
 */
function sniffImage(buf) {
  if (!buf) return null;
  if (buf.length > 8 && buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length > 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpg';
  if (buf.length > 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (buf.length > 6 && /^GIF8[79]a/.test(buf.toString('ascii', 0, 6))) return 'gif';
  return null;
}

module.exports = { IMAGE_MIME, sniffImage };
