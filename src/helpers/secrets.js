// Secret detection for diffs and prompts.
//
// Two jobs:
// - redactSecrets(): scrub credentials from anything sent to an AI provider,
//   so a key that is about to be committed doesn't also leak to a third
//   party.
// - findSecrets(): list the credentials a staged diff adds, so the commit
//   flows can warn before they end up in history.
//
// Only patterns with a recognisable shape are reported; the broad
// `password = "..."` style assignments are redacted but not reported, since
// they are noisy in tests and fixtures.

const REDACTED_RE = /\[REDACTED:[a-z-]+\]/;

const TOKEN_PATTERNS = [
  { kind: "anthropic-key", re: /\bsk-ant-[A-Za-z0-9_-]{20,}/g },
  { kind: "openrouter-key", re: /\bsk-or-v1-[A-Za-z0-9]{20,}/g },
  {
    kind: "api-key",
    re: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{20,}/g,
  },
  { kind: "aws-access-key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  {
    kind: "github-token",
    re: /\b(?:gh[pousr]_[A-Za-z0-9]{36,}|github_pat_[A-Za-z0-9_]{60,})/g,
  },
  { kind: "gitlab-token", re: /\bglpat-[A-Za-z0-9_-]{20,}/g },
  { kind: "google-api-key", re: /\bAIza[0-9A-Za-z_-]{35}/g },
  { kind: "slack-token", re: /\bxox[abposr]-[A-Za-z0-9-]{10,}/g },
  { kind: "stripe-key", re: /\b[sr]k_live_[A-Za-z0-9]{20,}/g },
  { kind: "npm-token", re: /\bnpm_[A-Za-z0-9]{36}\b/g },
];

// `password: "hunter22"`, `API_KEY='abc...'`, `"client_secret": "..."`.
// Only the quoted value is replaced.
const ASSIGNMENT_RE =
  /((?:password|passwd|pwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|client[_-]?secret)["']?\s*[:=]\s*)(["'])([^"'\s]{8,})\2/gi;

const KEY_BEGIN_RE = /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-----/;
const KEY_END_RE = /-----END (?:[A-Z0-9]+ )*PRIVATE KEY-----/;

function isRedactionDisabled(config) {
  return config && String(config.redactSecrets).toLowerCase() === "false";
}

/**
 * Secrets on one line of text: [{ kind, start, end }], non-overlapping.
 */
function scanLine(line) {
  const hits = [];
  for (const { kind, re } of TOKEN_PATTERNS) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(line))) {
      const start = m.index;
      const end = start + m[0].length;
      if (!hits.some((h) => start < h.end && end > h.start)) {
        hits.push({ kind, start, end });
      }
    }
  }
  return hits.sort((a, b) => a.start - b.start);
}

function redactLine(line) {
  let out = line;
  const hits = scanLine(line);
  for (let i = hits.length - 1; i >= 0; i--) {
    const { kind, start, end } = hits[i];
    out = out.slice(0, start) + `[REDACTED:${kind}]` + out.slice(end);
  }
  return out.replace(
    ASSIGNMENT_RE,
    (_match, lead, quote) => `${lead}${quote}[REDACTED:secret]${quote}`
  );
}

/**
 * Replace credentials in `text` with `[REDACTED:<kind>]` markers. Private
 * key blocks keep their BEGIN line; the key material is dropped. Works on
 * diffs (the +/-/space prefix is preserved) and on plain text.
 */
function redactSecrets(text) {
  if (!text) return text;
  const lines = String(text).split("\n");
  let inKey = false;
  const out = [];

  for (const line of lines) {
    if (inKey) {
      if (KEY_END_RE.test(line)) inKey = false;
      // Keep the diff prefix so hunks still line up.
      out.push(/^[+\- ]/.test(line) ? line[0] : "");
      continue;
    }
    if (KEY_BEGIN_RE.test(line)) {
      inKey = !KEY_END_RE.test(line);
      out.push(line.replace(/-----BEGIN[\s\S]*/, "[REDACTED:private-key]"));
      continue;
    }
    out.push(redactLine(line));
  }
  return out.join("\n");
}

/**
 * Apply redactSecrets to the content of chat messages.
 */
function redactMessages(messages) {
  return messages.map((message) =>
    typeof message.content === "string"
      ? { ...message, content: redactSecrets(message.content) }
      : message
  );
}

/**
 * Credentials added by a unified diff: [{ file, line, kind }]. `line` is
 * the line number in the new version of the file (null if unknown).
 */
function findSecrets(diff) {
  const findings = [];
  if (!diff) return findings;

  let file = null;
  let lineNo = null;
  let prev = "";

  for (const line of String(diff).split("\n")) {
    const afterHeader = prev.startsWith("--- ");
    prev = line;
    if (afterHeader && line.startsWith("+++ ")) {
      const target = line.slice(4).trim();
      file =
        target === "/dev/null"
          ? null
          : target.replace(/^"?b\//, "").replace(/"$/, "");
      continue;
    }
    if (line.startsWith("--- ") && lineNo == null) continue;
    if (line.startsWith("diff --git ")) {
      lineNo = null;
      continue;
    }

    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      lineNo = parseInt(hunk[1], 10);
      continue;
    }

    if (line.startsWith("+")) {
      const content = line.slice(1);
      if (KEY_BEGIN_RE.test(content)) {
        findings.push({ file, line: lineNo, kind: "private-key" });
      } else {
        for (const { kind } of scanLine(content)) {
          findings.push({ file, line: lineNo, kind });
        }
      }
      if (lineNo != null) lineNo++;
    } else if (!line.startsWith("-") && !line.startsWith("\\")) {
      if (lineNo != null) lineNo++;
    }
  }
  return findings;
}

/**
 * Whether text still contains a redaction marker (e.g. an AI answer that
 * echoed one back).
 */
function containsRedaction(text) {
  return REDACTED_RE.test(String(text || ""));
}

module.exports = {
  redactSecrets,
  redactMessages,
  findSecrets,
  containsRedaction,
  isRedactionDisabled,
};
