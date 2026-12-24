import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

test("threshold rejects a numeric prefix followed by invalid characters", () => {
  const cliPath = path.resolve("dist/cli.js");
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "docker-context-scout-test-"));
  let result;
  try {
    result = spawnSync(process.execPath, [cliPath, "--threshold", "1garbage"], {
      cwd,
      encoding: "utf8",
    });
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }

  assert.equal(result.status, 1);
  assert.match(result.stderr, /invalid threshold value/);
});

test("rejects unknown options while accepting documented options and paths", () => {
  const cliPath = path.resolve("dist/cli.js");
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "docker-context-scout-test-"));
  try {
    const typo = spawnSync(process.execPath, [cliPath, "--fixx", "--json"], { cwd, encoding: "utf8" });
    assert.equal(typo.status, 1);
    assert.match(typo.stderr, /unknown option "--fixx"/);
    assert.equal(typo.stdout, "");

    const invalid = spawnSync(process.execPath, [cliPath, "--thresold", "10"], { cwd, encoding: "utf8" });
    assert.equal(invalid.status, 1);
    assert.match(invalid.stderr, /unknown option "--thresold"/);
    assert.equal(invalid.stdout, "");

    const valid = spawnSync(process.execPath, [cliPath, cwd, "--threshold", "10", "--json"], { encoding: "utf8" });
    assert.equal(valid.status, 0, valid.stderr);
    assert.equal(JSON.parse(valid.stdout).analyzedPath, cwd);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("rejects multiple analysis paths instead of silently ignoring the extra paths", () => {
  const cliPath = path.resolve("dist/cli.js");
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "docker-context-scout-test-"));
  const first = path.join(cwd, "first");
  const second = path.join(cwd, "second");
  fs.mkdirSync(first);
  fs.mkdirSync(second);
  try {
    const result = spawnSync(process.execPath, [cliPath, first, second], { encoding: "utf8" });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /only one analysis path may be provided/);
    assert.equal(result.stdout, "");
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("rejects duplicate threshold options instead of silently ignoring the extra value", () => {
  const cliPath = path.resolve("dist/cli.js");
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "docker-context-scout-test-"));
  try {
    const result = spawnSync(process.execPath, [cliPath, "--threshold", "1", "--threshold", "2"], {
      cwd,
      encoding: "utf8",
    });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /--threshold may only be provided once/);
    assert.equal(result.stdout, "");
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

for (const value of [" ", "0x10", "Infinity", "1e308"]) {
  test(`threshold rejects non-decimal input ${JSON.stringify(value)}`, () => {
    const cliPath = path.resolve("dist/cli.js");
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "docker-context-scout-test-"));
    try {
      const result = spawnSync(process.execPath, [cliPath, "--threshold", value], { cwd, encoding: "utf8" });
      assert.equal(result.status, 1);
      assert.match(result.stderr, /invalid threshold value/);
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });
}

for (const value of ["0", "0.5", ".5", "+1", "1e1", "1.5e-1"]) {
  test(`threshold accepts complete decimal input ${JSON.stringify(value)}`, () => {
    const cliPath = path.resolve("dist/cli.js");
    const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "docker-context-scout-test-"));
    try {
      const result = spawnSync(process.execPath, [cliPath, "--threshold", value], { cwd, encoding: "utf8" });
      assert.equal(result.status, 0, result.stderr);
      assert.doesNotMatch(result.stderr, /invalid threshold value/);
    } finally {
      fs.rmSync(cwd, { recursive: true, force: true });
    }
  });
}

test("default report shows all retained top offenders", () => {
  const cliPath = path.resolve("dist/cli.js");
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "docker-context-scout-test-"));
  try {
    for (let i = 0; i < 11; i++) {
      fs.writeFileSync(path.join(cwd, `file-${i}.txt`), "x");
    }

    const result = spawnSync(process.execPath, [cliPath, cwd], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.equal((result.stdout.match(/^  \[file\]/gm) ?? []).length, 11);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("pretty output labels powers of 1024 with binary byte units", () => {
  const cliPath = path.resolve("dist/cli.js");
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "docker-context-scout-test-"));
  try {
    fs.writeFileSync(path.join(cwd, "one-kib.bin"), Buffer.alloc(1024));

    const result = spawnSync(process.execPath, [cliPath, cwd], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Total size:\s+1\.0 KiB/);
    assert.match(result.stdout, /one-kib\.bin\s+1\.0 KiB/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("pretty output promotes rounded values at binary unit boundaries", () => {
  const cliPath = path.resolve("dist/cli.js");
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "docker-context-scout-test-"));
  try {
    fs.writeFileSync(path.join(cwd, "near-mib.bin"), Buffer.alloc(1024 * 1024 - 1));

    const result = spawnSync(process.execPath, [cliPath, cwd], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Total size:\s+1\.00 MiB/);
    assert.match(result.stdout, /near-mib\.bin\s+1\.00 MiB/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("pretty output promotes values rounded to GiB", () => {
  const cliPath = path.resolve("dist/cli.js");
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "docker-context-scout-test-"));
  try {
    const file = fs.openSync(path.join(cwd, "near-gib.bin"), "w");
    fs.ftruncateSync(file, 1024 * 1024 * 1024 - 1);
    fs.closeSync(file);

    const result = spawnSync(process.execPath, [cliPath, cwd], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /Total size:\s+1\.00 GiB/);
    assert.match(result.stdout, /near-gib\.bin\s+1\.00 GiB/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("empty default report says no items were found without a threshold", () => {
  const cliPath = path.resolve("dist/cli.js");
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "docker-context-scout-test-"));
  try {
    const result = spawnSync(process.execPath, [cliPath, cwd], { encoding: "utf8" });
    assert.equal(result.status, 0, result.stderr);
    assert.match(result.stdout, /No items found\./);
    assert.doesNotMatch(result.stdout, /No items above 0 B\./);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("threshold only shows entries strictly above the configured size", () => {
  const cliPath = path.resolve("dist/cli.js");
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "docker-context-scout-test-"));
  try {
    fs.writeFileSync(path.join(cwd, "exact.bin"), Buffer.alloc(1024 * 1024));
    fs.writeFileSync(path.join(cwd, "above.bin"), Buffer.alloc(2 * 1024 * 1024));

    const result = spawnSync(process.execPath, [cliPath, cwd, "--threshold", "1"], {
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /exact\.bin/);
    assert.match(result.stdout, /above\.bin/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("explicit zero threshold hides zero-byte entries", () => {
  const cliPath = path.resolve("dist/cli.js");
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "docker-context-scout-test-"));
  try {
    fs.writeFileSync(path.join(cwd, "content.bin"), "x");
    fs.writeFileSync(path.join(cwd, "zero.bin"), "");

    const result = spawnSync(process.execPath, [cliPath, cwd, "--threshold", "0"], {
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    assert.doesNotMatch(result.stdout, /zero\.bin/);
    assert.match(result.stdout, /content\.bin/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("json mode combined with fix outputs parseable JSON on stdout and status on stderr", () => {
  const cliPath = path.resolve("dist/cli.js");
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "docker-context-scout-test-"));
  try {
    fs.mkdirSync(path.join(cwd, ".git"));
    fs.writeFileSync(path.join(cwd, ".git", "HEAD"), "ref: refs/heads/main\n");

    const result = spawnSync(process.execPath, [cliPath, cwd, "--json", "--fix"], {
      encoding: "utf8",
    });
    assert.equal(result.status, 0, result.stderr);
    const parsed = JSON.parse(result.stdout);
    assert.equal(typeof parsed, "object");
    assert.match(result.stderr, /Created .*?\.dockerignore with \d+ rules/);

    const secondResult = spawnSync(process.execPath, [cliPath, cwd, "--json", "--fix"], {
      encoding: "utf8",
    });
    assert.equal(secondResult.status, 0, secondResult.stderr);
    JSON.parse(secondResult.stdout);
    assert.match(secondResult.stderr, /Nothing to add - no new suggestions\./);

    fs.mkdirSync(path.join(cwd, "node_modules"));
    fs.writeFileSync(path.join(cwd, "node_modules", "package.json"), "{}");
    const thirdResult = spawnSync(process.execPath, [cliPath, cwd, "--json", "--fix"], {
      encoding: "utf8",
    });
    assert.equal(thirdResult.status, 0, thirdResult.stderr);
    JSON.parse(thirdResult.stdout);
    assert.match(thirdResult.stderr, /Appended \d+ rules to /);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("pretty output reports existing empty or comment-only .dockerignore as 0 existing rules", () => {
  const cliPath = path.resolve("dist/cli.js");
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "docker-context-scout-test-"));
  try {
    const absent = spawnSync(process.execPath, [cliPath, cwd], { encoding: "utf8" });
    assert.equal(absent.status, 0, absent.stderr);
    assert.match(absent.stdout, /\.dockerignore: not found/);

    fs.writeFileSync(path.join(cwd, ".dockerignore"), "");
    const empty = spawnSync(process.execPath, [cliPath, cwd], { encoding: "utf8" });
    assert.equal(empty.status, 0, empty.stderr);
    assert.match(empty.stdout, /\.dockerignore: 0 existing rules/);
    assert.doesNotMatch(empty.stdout, /\.dockerignore: not found/);

    fs.writeFileSync(path.join(cwd, ".dockerignore"), "# comment only\n\n   \n# another comment\n");
    const commentOnly = spawnSync(process.execPath, [cliPath, cwd], { encoding: "utf8" });
    assert.equal(commentOnly.status, 0, commentOnly.stderr);
    assert.match(commentOnly.stdout, /\.dockerignore: 0 existing rules/);
    assert.doesNotMatch(commentOnly.stdout, /\.dockerignore: not found/);
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});

test("fix mode formats .dockerignore write errors cleanly in text and json modes", (t) => {
  if (process.platform === "win32" || process.getuid?.() === 0) {
    t.skip("POSIX write permissions are not enforced on Windows or as root");
    return;
  }

  const cliPath = path.resolve("dist/cli.js");
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "docker-context-scout-test-"));
  const readOnlyDir = path.join(cwd, "readonly-dir");
  const readOnlyFileDir = path.join(cwd, "readonly-file");

  t.after(() => {
    if (fs.existsSync(readOnlyDir)) {
      fs.chmodSync(readOnlyDir, 0o755);
    }
    const dockerignoreFile = path.join(readOnlyFileDir, ".dockerignore");
    if (fs.existsSync(dockerignoreFile)) {
      fs.chmodSync(dockerignoreFile, 0o644);
    }
    fs.rmSync(cwd, { recursive: true, force: true });
  });

  // Case 1: writeFileSync failure in a read-only directory
  fs.mkdirSync(path.join(readOnlyDir, ".git"), { recursive: true });
  fs.writeFileSync(path.join(readOnlyDir, ".git", "HEAD"), "ref: refs/heads/main\n");
  fs.chmodSync(readOnlyDir, 0o555);

  const textWriteFail = spawnSync(process.execPath, [cliPath, readOnlyDir, "--fix"], {
    encoding: "utf8",
  });
  assert.equal(textWriteFail.status, 1);
  assert.match(textWriteFail.stderr, /^Error: EACCES: permission denied/m);
  assert.doesNotMatch(textWriteFail.stderr, /at Object\.writeFileSync|at Module\.writeFileSync/);

  const jsonWriteFail = spawnSync(process.execPath, [cliPath, readOnlyDir, "--json", "--fix"], {
    encoding: "utf8",
  });
  assert.equal(jsonWriteFail.status, 1);
  assert.equal(typeof JSON.parse(jsonWriteFail.stdout), "object");
  const parsedWriteErr = JSON.parse(jsonWriteFail.stderr);
  assert.match(parsedWriteErr.error, /EACCES: permission denied/);

  // Case 2: appendFileSync failure on a read-only .dockerignore file
  fs.mkdirSync(path.join(readOnlyFileDir, ".git"), { recursive: true });
  fs.writeFileSync(path.join(readOnlyFileDir, ".git", "HEAD"), "ref: refs/heads/main\n");
  const dockerignorePath = path.join(readOnlyFileDir, ".dockerignore");
  fs.writeFileSync(dockerignorePath, "# existing\n");
  fs.chmodSync(dockerignorePath, 0o444);

  const textAppendFail = spawnSync(process.execPath, [cliPath, readOnlyFileDir, "--fix"], {
    encoding: "utf8",
  });
  assert.equal(textAppendFail.status, 1);
  assert.match(textAppendFail.stderr, /^Error: EACCES: permission denied/m);
  assert.doesNotMatch(textAppendFail.stderr, /at Object\.writeFileSync|at Module\.writeFileSync/);

  const jsonAppendFail = spawnSync(process.execPath, [cliPath, readOnlyFileDir, "--json", "--fix"], {
    encoding: "utf8",
  });
  assert.equal(jsonAppendFail.status, 1);
  assert.equal(typeof JSON.parse(jsonAppendFail.stdout), "object");
  const parsedAppendErr = JSON.parse(jsonAppendFail.stderr);
  assert.match(parsedAppendErr.error, /EACCES: permission denied/);
});

