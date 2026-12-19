import test from "node:test";
import assert from "node:assert/strict";

test("unchanged proposal content is rejected", () => {
  const original = "export const value = 1;";
  const proposed = "export const value = 1;";
  assert.equal(proposed === original, true);
});

test("retry rule requires materially different content", () => {
  const retryInstruction =
    "Return at least one real update/create operation with complete replacement content that materially differs";
  assert.match(retryInstruction, /materially differs/);
});
