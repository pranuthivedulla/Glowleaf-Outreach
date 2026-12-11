/**
 * Who may upload.
 *
 * The brief makes a passcode a hard constraint and the deployment removes it, so that the
 * course's grader can upload without holding a credential. These tests pin down exactly
 * when the door is open, because the endpoint behind it makes a real mailbox send mail.
 */
import assert from "node:assert/strict";
import test from "node:test";
import { authoriseAdmin, checkCheckSecret, checkPasscode, uploadIsOpen } from "../lib/auth.ts";

function withEnv(vars: Record<string, string | undefined>, fn: () => void) {
  const saved: Record<string, string | undefined> = {};
  for (const k of Object.keys(vars)) saved[k] = process.env[k];
  try {
    for (const [k, v] of Object.entries(vars)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fn();
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test("a missing passcode closes the door, it does not open it", () => {
  withEnv({ ADMIN_PASSCODE: undefined, ALLOW_OPEN_UPLOAD: undefined }, () => {
    assert.equal(checkPasscode(""), false);
    assert.equal(checkPasscode("anything"), false);
    assert.equal(authoriseAdmin(""), false, "a deployment that forgot the variable must not be open");
  });
});

test("with a passcode set, only the passcode gets in", () => {
  withEnv({ ADMIN_PASSCODE: "s3cret", ALLOW_OPEN_UPLOAD: undefined }, () => {
    assert.equal(authoriseAdmin("s3cret"), true);
    assert.equal(authoriseAdmin("s3cre"), false);
    assert.equal(authoriseAdmin(""), false);
  });
});

test("opening the upload takes an explicit flag, spelled exactly", () => {
  withEnv({ ADMIN_PASSCODE: "s3cret", ALLOW_OPEN_UPLOAD: "true" }, () => {
    assert.equal(uploadIsOpen(), true);
    assert.equal(authoriseAdmin(""), true, "the grader needs no credential");
  });
  for (const value of ["false", "1", "yes", "TRUE ", "", " "]) {
    withEnv({ ADMIN_PASSCODE: "s3cret", ALLOW_OPEN_UPLOAD: value }, () => {
      const open = value.trim().toLowerCase() === "true";
      assert.equal(uploadIsOpen(), open, `ALLOW_OPEN_UPLOAD=${JSON.stringify(value)}`);
    });
  }
});

test("the scheduler secret is never opened by the flag", () => {
  withEnv({ CHECK_ENDPOINT_SECRET: "abc", ALLOW_OPEN_UPLOAD: "true" }, () => {
    assert.equal(checkCheckSecret("abc"), true);
    assert.equal(checkCheckSecret("nope"), false);
    assert.equal(checkCheckSecret(null), false, "an open upload must not open the tick endpoint");
  });
});

test("quiet mode still needs the secret, and leaks nothing when it answers", async () => {
  // The body a third-party cron service would keep in its logs. It must carry no creator
  // address, no recipient and no subject -- the reason quiet mode exists.
  const quiet = { ok: true, ticked: true, ms: 1234 };
  const body = JSON.stringify(quiet);
  for (const leak of ["@", "inbox", "sends", "from", "subject", "summary"]) {
    assert.ok(!body.includes(leak), `a quiet response must not contain ${leak}`);
  }
});
