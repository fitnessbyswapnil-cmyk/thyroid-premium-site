/**
 * RETIRED 9-Dec-2026 (OPS-03). Not run: `npm test` only looks in lib/.
 *
 * These tests pinned /api/admin/replay-schedule and its planner
 * (retired/2026-12/lib/replay-plan.ts). They were moved here, unchanged, out of
 * lib/owner-test-routing.test.ts in the commit that retired the route. To bring
 * the route back, move the three files back and put these tests back in that
 * file, which still holds the helpers they use (withOwnerList, posted,
 * TEST_OWNER, WOMAN, read).
 */

test("replay BLOCKED: the owner's own booking goes to Test Events, or is not sent, under schedule_<uid>", () => {
  withOwnerList(() => {
    assert.deepEqual(planScheduleReplay("uid_test_1", TEST_OWNER, "TEST12345"), {
      action: "send",
      eventId: "schedule_uid_test_1",
      testCode: "TEST12345",
    });
    for (const code of ["", "LIVE1", "TEST"]) {
      assert.deepEqual(
        planScheduleReplay("uid_test_1", TEST_OWNER, code),
        { action: "skip", eventId: "schedule_uid_test_1", reason: "owner_test" },
        `code=${code || "(none)"}`,
      );
    }
    // Phone alone, as Cal.com gives it, is enough.
    assert.equal(planScheduleReplay("uid_test_2", { name: "Anyone", phone: `+91 ${TEST_OWNER_PHONE}` }, "").action, "skip");
  });
});

test("replay SENT: a real booking is a real send with schedule_<uid> and never a test code", () => {
  withOwnerList(() => {
    for (const code of ["TEST12345", "", "LIVE1"]) {
      const plan = planScheduleReplay("uid_test_1", WOMAN, code);
      assert.deepEqual(plan, { action: "send", eventId: "schedule_uid_test_1" }, `code=${code || "(none)"}`);
      assert.ok(!("testCode" in plan), "a configured code never reaches a real booking");
    }
  });
});

test("the replay planner reads META_TEST_EVENT_CODE itself when no code is passed, as the route calls it", () => {
  const saved = process.env.META_TEST_EVENT_CODE;
  try {
    withOwnerList(() => {
      process.env.META_TEST_EVENT_CODE = "TEST4242";
      assert.deepEqual(planScheduleReplay("uid_test_1", TEST_OWNER), { action: "send", eventId: "schedule_uid_test_1", testCode: "TEST4242" });
      assert.deepEqual(planScheduleReplay("uid_test_1", WOMAN), { action: "send", eventId: "schedule_uid_test_1" });
      delete process.env.META_TEST_EVENT_CODE;
      assert.deepEqual(planScheduleReplay("uid_test_1", TEST_OWNER), { action: "skip", eventId: "schedule_uid_test_1", reason: "owner_test" });
      assert.deepEqual(planScheduleReplay("uid_test_1", WOMAN), { action: "send", eventId: "schedule_uid_test_1" });
    });
  } finally {
    if (saved === undefined) delete process.env.META_TEST_EVENT_CODE;
    else process.env.META_TEST_EVENT_CODE = saved;
  }
});

test("replay, over the wire: owner + code carries test_event_code; a real booking does not; owner + no code fetches nothing", async () => {
  /** The route's own order: plan, skip or send. */
  async function replayAs(who: Parameters<typeof planScheduleReplay>[1], code: string) {
    const plan = planScheduleReplay("uid_test_7", who, code);
    if (plan.action === "skip") return "skipped";
    await sendCAPIEvent("Schedule", {
      eventId: plan.eventId,
      sourceUrl: "https://www.swapnilumbarkarfitness.in/book-session",
      userData: {},
      customData: { value: 0, currency: "INR" },
      ...(plan.testCode ? { testCode: plan.testCode } : {}),
    });
    return "sent";
  }
  const savedEmails = process.env.OWNER_TEST_EMAILS;
  const savedPhones = process.env.OWNER_TEST_PHONES;
  process.env.OWNER_TEST_EMAILS = TEST_OWNER_EMAIL;
  process.env.OWNER_TEST_PHONES = TEST_OWNER_PHONE;
  try {
    posted.length = 0;
    assert.equal(await replayAs(TEST_OWNER, "TEST777"), "sent");
    assert.equal(posted.length, 1);
    assert.equal(posted[0].test_event_code, "TEST777");
    assert.equal(posted[0].data[0].event_id, "schedule_uid_test_7");

    posted.length = 0;
    assert.equal(await replayAs(WOMAN, "TEST777"), "sent");
    assert.equal(posted.length, 1);
    assert.ok(!("test_event_code" in posted[0]));
    assert.equal(posted[0].data[0].event_id, "schedule_uid_test_7", "the same id either way");

    posted.length = 0;
    assert.equal(await replayAs(TEST_OWNER, ""), "skipped");
    assert.equal(posted.length, 0);
  } finally {
    if (savedEmails === undefined) delete process.env.OWNER_TEST_EMAILS;
    else process.env.OWNER_TEST_EMAILS = savedEmails;
    if (savedPhones === undefined) delete process.env.OWNER_TEST_PHONES;
    else process.env.OWNER_TEST_PHONES = savedPhones;
  }
});

test("/api/admin/replay-schedule plans before it sends, skips the owner, and never reads the code itself", () => {
  const REPLAY = read("app/api/admin/replay-schedule/route.ts");
  const plan = REPLAY.indexOf("const plan = planScheduleReplay(uid, { name, email, phone });");
  const skip = REPLAY.indexOf('if (plan.action === "skip") {', plan);
  const send = REPLAY.indexOf('sendCAPIEvent("Schedule"');
  assert.ok(plan > 0 && skip > plan && send > skip, "planned, and the owner skipped, before the Schedule send");
  assert.match(REPLAY.slice(skip, send), /return \{\s*status: 200,/, "a skip is answered, not sent");
  const call = REPLAY.slice(send, REPLAY.indexOf("});", send));
  assert.match(call, /eventId: `schedule_\$\{uid\}`,/, "the id is unchanged");
  assert.match(call, /\.\.\.\(plan\.testCode \? \{ testCode: plan\.testCode \} : \{\}\),/, "only the plan's code");
  assert.doesNotMatch(REPLAY, /process\.env\.META_TEST_EVENT_CODE/, "the route asks the planner, not the env");
  assert.equal([...REPLAY.matchAll(/sendCAPIEvent\(/g)].length, 1, "still one send, of one event");
});
