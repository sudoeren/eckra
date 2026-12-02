const fs = require("fs");
const os = require("os");
const path = require("path");

/**
 * Write `content` to a fresh temp file, run `fn(filePath)`, then remove it.
 *
 * The file lives in its own mkdtemp directory (0700) and is created with the
 * exclusive `wx` flag (0600), so another local user can't pre-plant a symlink
 * at a predictable path in the shared temp dir to redirect the write or read
 * the content.
 */
async function withTempFile(content, fn, { prefix = "eckra-", name } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  const file = path.join(dir, name || "data");
  try {
    fs.writeFileSync(file, content == null ? "" : content, {
      mode: 0o600,
      flag: "wx",
    });
    return await fn(file);
  } finally {
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch {}
  }
}

module.exports = { withTempFile };
