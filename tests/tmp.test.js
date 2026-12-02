const fs = require("fs");
const os = require("os");
const path = require("path");
const { withTempFile } = require("../src/helpers/tmp");

describe("withTempFile", () => {
  test("writes content to a private file and removes it afterwards", async () => {
    let seen;
    const result = await withTempFile("hello", async (file) => {
      seen = file;
      expect(fs.readFileSync(file, "utf8")).toBe("hello");
      expect(path.dirname(file).startsWith(os.tmpdir())).toBe(true);
      if (process.platform !== "win32") {
        expect(fs.statSync(file).mode & 0o777).toBe(0o600);
        expect(fs.statSync(path.dirname(file)).mode & 0o777).toBe(0o700);
      }
      return 42;
    });
    expect(result).toBe(42);
    expect(fs.existsSync(seen)).toBe(false);
    expect(fs.existsSync(path.dirname(seen))).toBe(false);
  });

  test("cleans up when the callback throws", async () => {
    let seen;
    await expect(
      withTempFile("x", (file) => {
        seen = file;
        throw new Error("boom");
      })
    ).rejects.toThrow("boom");
    expect(fs.existsSync(path.dirname(seen))).toBe(false);
  });

  test("uses a fresh directory per call", async () => {
    const a = await withTempFile("", (f) => f, { name: "body.md" });
    const b = await withTempFile("", (f) => f, { name: "body.md" });
    expect(a).not.toBe(b);
    expect(path.basename(a)).toBe("body.md");
  });
});
