const assert = require("node:assert/strict");
const test = require("node:test");
const { cutoffUpdates } = require("../functions/sessions");

test("cutoff covers each other account once and never the LINE user's own account", () => {
  assert.deepEqual(cutoffUpdates("Uaaa", ["mail1", false, "mail1", "line:Uaaa", null, "mail2"], 77), {
    "session_cutoff/mail1": 77, "session_cutoff/mail2": 77,
  });
  assert.deepEqual(cutoffUpdates("Uaaa", [false, false], 77), {});
});
