import { test } from "node:test";
import assert from "node:assert/strict";
import { enforceCitations } from "../netlify/lib/story.mts";

const lines = [
  { repo: "foundry-rs/foundry", number: 18691 },
  { repo: "openwallet-foundation/acapy", number: 4287 },
];

test("keeps cited sentences and strikes the rest", () => {
  const out = enforceCitations(
    "In November you gave cheatcodes a new read only view [foundry-rs/foundry#18691]. You were amazing all year. " +
      "Then jamshale merged your array order fix [openwallet-foundation/acapy#4287].",
    lines,
  );
  assert.equal(out.sentences.length, 2);
  assert.equal(out.struck, 1);
  assert.deepEqual(out.sentences[0].cites, ["foundry-rs/foundry#18691"]);
  assert.ok(!out.sentences[0].text.includes("["));
});

test("drops invented citations", () => {
  const out = enforceCitations("You fixed the kernel [torvalds/linux#1]. ", lines);
  assert.equal(out.sentences.length, 0);
  assert.equal(out.struck, 1);
});

test("accepts citations after the full stop and in lists", () => {
  const out = enforceCitations(
    "Two maintainers took your work this year. [foundry-rs/foundry#18691, openwallet-foundation/acapy#4287]",
    lines,
  );
  assert.equal(out.sentences.length, 1);
  assert.equal(out.sentences[0].cites.length, 2);
  assert.equal(out.sentences[0].text, "Two maintainers took your work this year.");
});

test("is case insensitive on the citation", () => {
  const out = enforceCitations("A fix landed [Foundry-RS/Foundry#18691].", lines);
  assert.equal(out.sentences.length, 1);
  assert.equal(out.sentences[0].cites[0], "foundry-rs/foundry#18691");
});
