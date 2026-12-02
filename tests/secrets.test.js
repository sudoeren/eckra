const {
  redactSecrets,
  redactMessages,
  findSecrets,
  containsRedaction,
  isRedactionDisabled,
} = require("../src/helpers/secrets");

const AWS = "AKIA" + "ABCDEFGHIJKLMNOP";
const GH = "ghp_" + "a".repeat(36);
const ANT = "sk-ant-api03-" + "x".repeat(30);

describe("redactSecrets", () => {
  test("replaces recognisable tokens and keeps the rest of the line", () => {
    const out = redactSecrets(`+const key = "${AWS}"; // aws`);
    expect(out).toBe('+const key = "[REDACTED:aws-access-key]"; // aws');
  });

  test("labels Anthropic keys before the generic sk- pattern", () => {
    expect(redactSecrets(ANT)).toBe("[REDACTED:anthropic-key]");
    expect(redactSecrets("sk-proj-" + "y".repeat(30))).toBe(
      "[REDACTED:api-key]"
    );
  });

  test("redacts quoted values of password/secret style assignments", () => {
    expect(redactSecrets('password: "hunter2hunter2"')).toBe(
      'password: "[REDACTED:secret]"'
    );
    expect(redactSecrets("API_KEY='abcdefgh12345'")).toBe(
      "API_KEY='[REDACTED:secret]'"
    );
  });

  test("drops private key material but keeps diff prefixes", () => {
    const diff = [
      "+-----BEGIN RSA PRIVATE KEY-----",
      "+MIIEowIBAAKCAQEA0123456789",
      "+-----END RSA PRIVATE KEY-----",
      " unchanged",
    ].join("\n");
    expect(redactSecrets(diff)).toBe(
      ["+[REDACTED:private-key]", "+", "+", " unchanged"].join("\n")
    );
  });

  test("leaves ordinary code alone", () => {
    const code = "+const sky = 'blue';\n-function task() {}";
    expect(redactSecrets(code)).toBe(code);
  });

  test("redactMessages only touches string content", () => {
    const out = redactMessages([
      { role: "user", content: GH },
      { role: "user", content: [{ type: "image" }] },
    ]);
    expect(out[0].content).toBe("[REDACTED:github-token]");
    expect(out[1].content).toEqual([{ type: "image" }]);
  });
});

describe("findSecrets", () => {
  const diff = [
    "diff --git a/config.js b/config.js",
    "index 111..222 100644",
    "--- a/config.js",
    "+++ b/config.js",
    "@@ -1,3 +1,4 @@",
    " const a = 1;",
    `-const old = "${GH}";`,
    `+const token = "${GH}";`,
    "+const ok = true;",
    `+const aws = "${AWS}";`,
    "diff --git a/id_rsa b/id_rsa",
    "new file mode 100644",
    "--- /dev/null",
    "+++ b/id_rsa",
    "@@ -0,0 +1,2 @@",
    "+-----BEGIN OPENSSH PRIVATE KEY-----",
    "+abc",
  ].join("\n");

  test("reports added secrets with file and new line number", () => {
    expect(findSecrets(diff)).toEqual([
      { file: "config.js", line: 2, kind: "github-token" },
      { file: "config.js", line: 4, kind: "aws-access-key" },
      { file: "id_rsa", line: 1, kind: "private-key" },
    ]);
  });

  test("ignores removed lines and generic assignments", () => {
    const removedOnly = [
      "--- a/x.js",
      "+++ b/x.js",
      "@@ -1 +1 @@",
      `-const t = "${GH}";`,
      '+const password = "hunter2hunter2";',
    ].join("\n");
    expect(findSecrets(removedOnly)).toEqual([]);
  });

  test("an added line starting with ++ is not a file header", () => {
    const tricky = [
      "--- a/x.txt",
      "+++ b/x.txt",
      "@@ -1 +1,2 @@",
      " a",
      `+++ ${AWS}`,
    ].join("\n");
    expect(findSecrets(tricky)).toEqual([
      { file: "x.txt", line: 2, kind: "aws-access-key" },
    ]);
  });

  test("empty input", () => {
    expect(findSecrets("")).toEqual([]);
  });
});

describe("helpers", () => {
  test("containsRedaction", () => {
    expect(containsRedaction("x [REDACTED:api-key] y")).toBe(true);
    expect(containsRedaction("nothing")).toBe(false);
  });

  test("isRedactionDisabled accepts boolean and string false", () => {
    expect(isRedactionDisabled({ redactSecrets: false })).toBe(true);
    expect(isRedactionDisabled({ redactSecrets: "false" })).toBe(true);
    expect(isRedactionDisabled({ redactSecrets: true })).toBe(false);
    expect(isRedactionDisabled({})).toBe(false);
  });
});
