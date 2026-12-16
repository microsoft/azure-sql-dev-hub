import { test } from "node:test";
import assert from "node:assert/strict";
import { reviewTime } from "../apps/web/review-time.ts";

test("measure the visible review before confirmation, excluding time away and later revisions", () => {
  let clock = 200;
  const timer = reviewTime(false, () => clock);
  clock += 1000;
  assert.equal(timer.read(), 0);
  timer.setVisible(true);
  clock += 31;
  timer.setVisible(true);
  clock += 15;
  assert.equal(timer.read(), 46);
  timer.setVisible(false);
  clock += 5000;
  timer.setVisible(false);
  clock += 6000;
  assert.equal(timer.read(), 46);
  timer.setVisible(true);
  clock += 60;
  const clicked = timer.read();
  clock += 400;
  assert.equal(clicked, 106);
  assert.equal(reviewTime(true, () => clock).read(), 0);
});
