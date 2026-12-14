import assert from "node:assert/strict";
import test from "node:test";
import { listenForDoubleShift } from "../src/quick-open.ts";

function keyboard() {
  const target = new EventTarget();
  let opens = 0;
  const dispose = listenForDoubleShift(target, () => opens++);
  function send(type, timeStamp, options = {}) {
    const event = new Event(type, { cancelable: true });
    Object.defineProperty(event, "timeStamp", { value: timeStamp });
    Object.assign(event, { key: "Shift" }, options);
    assert.ok(target.dispatchEvent(event));
  }
  function tap(time, options) {
    send("keydown", time, options);
    send("keyup", time + 40, options);
  }
  return { send, tap, dispose, opens: () => opens };
}

test("two Shift taps open once on release and stop after cleanup", () => {
  const keys = keyboard();
  keys.tap(0);
  keys.send("keydown", 180);
  assert.equal(keys.opens(), 0);
  keys.send("keyup", 220);
  keys.tap(280);
  assert.equal(keys.opens(), 1);
  keys.dispose();
  keys.tap(390);
  keys.tap(500);
  assert.equal(keys.opens(), 1);
});

test("slow, held, modified or interrupted Shift taps do not open search", () => {
  for (const options of [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { repeat: true }, { isComposing: true }]) {
    const keys = keyboard();
    keys.tap(0);
    keys.tap(120, options);
    assert.equal(keys.opens(), 0);
  }
  for (const type of ["pointerdown", "blur", "keydown"]) {
    const keys = keyboard();
    keys.tap(0);
    keys.send(type, 70, { key: "ArrowLeft" });
    keys.tap(130);
    assert.equal(keys.opens(), 0);
  }
  const keys = keyboard();
  keys.tap(0);
  keys.tap(700);
  keys.send("keydown", 800);
  keys.send("keyup", 1500);
  keys.tap(1550);
  assert.equal(keys.opens(), 0);
});
