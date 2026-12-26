import { test } from "node:test";
import assert from "node:assert/strict";
import { Codes } from "../src/codes.ts";

const NOW = 1_800_000_000_000, MINUTES = 60_000;

test("the QR's code ends the digits, and the other way round", () => {
  const codes = new Codes();
  const one = codes.make("phone", NOW);
  assert.match(one.digits!, /^\d{8}$/);
  assert.equal(one.ends, NOW + 10 * MINUTES);
  assert.equal(codes.take("phone", { code: one.code }, NOW), true);
  assert.equal(codes.take("phone", { digits: one.digits! }, NOW), false);
  const two = codes.make("phone", NOW);
  assert.equal(codes.take("phone", { digits: `${two.digits!.slice(0, 4)} ${two.digits!.slice(4)}` }, NOW), true, "typed with a space, as it's shown");
  assert.equal(codes.take("phone", { code: two.code }, NOW), false);
});

const wrong = (digits: string) => digits.replace(/^./, (first) => String((Number(first) + 1) % 10));

test("the fifth wrong try ends both", () => {
  const codes = new Codes(), four = codes.make("phone", NOW);
  for (let i = 0; i < 4; i++) assert.equal(codes.take("phone", { digits: wrong(four.digits!) }, NOW), false);
  assert.equal(codes.take("phone", { digits: four.digits! }, NOW), true);
  const five = codes.make("phone", NOW);
  for (let i = 0; i < 5; i++) codes.take("phone", { digits: wrong(five.digits!) }, NOW);
  assert.equal(codes.take("phone", { digits: five.digits! }, NOW), false);
  assert.equal(codes.take("phone", { code: five.code }, NOW), false);
});

test("after 10 minutes neither works, and no code is open", () => {
  const codes = new Codes(), late = codes.make("phone", NOW);
  assert.equal(codes.open(NOW + 10 * MINUTES - 1), true);
  assert.equal(codes.open(NOW + 10 * MINUTES), false);
  assert.equal(codes.take("phone", { digits: late.digits! }, NOW + 10 * MINUTES), false);
  assert.equal(codes.take("phone", { code: late.code }, NOW + 10 * MINUTES), false);
});

test("a code works only at its own door", () => {
  const codes = new Codes(), phone = codes.make("phone", NOW), mac = codes.make("mac", NOW);
  assert.equal(mac.digits, null);
  assert.equal(codes.take("mac", { code: phone.code }, NOW), false);
  assert.equal(codes.take("mac", { digits: phone.digits! }, NOW), false);
  assert.equal(codes.take("phone", { code: mac.code }, NOW), false);
  assert.equal(codes.take("phone", { code: phone.code }, NOW), true, "a try at the wrong door doesn't use it up");
  assert.equal(codes.take("mac", { code: mac.code }, NOW), true);
});

test("a new code for a phone ends the last one, and the Mac can have several", () => {
  const codes = new Codes(), first = codes.make("phone", NOW), second = codes.make("phone", NOW);
  assert.equal(codes.take("phone", { code: first.code }, NOW), false);
  assert.equal(codes.take("phone", { digits: second.digits! }, NOW), true);
  const macs = [codes.make("mac", NOW), codes.make("mac", NOW)];
  for (const { code } of macs) assert.equal(codes.take("mac", { code }, NOW), true);
});

test("nothing, or something odd, is never a code", () => {
  const codes = new Codes();
  codes.make("phone", NOW);
  for (const given of [{}, { code: "" }, { digits: "" }, { code: null }, { digits: 12345678 }, { code: ["x"] }, { digits: "x" }]) assert.equal(codes.take("phone", given as any, NOW), false);
});

test("it says how many phones have come in with a code", () => {
  const codes = new Codes(), one = codes.make("phone", NOW), mac = codes.make("mac", NOW);
  assert.equal(codes.came, 0);
  codes.take("mac", { code: mac.code }, NOW);
  codes.take("phone", { digits: "0" }, NOW);
  assert.equal(codes.came, 0);
  codes.take("phone", { code: one.code }, NOW);
  codes.take("phone", { code: one.code }, NOW);
  assert.equal(codes.came, 1);
});
