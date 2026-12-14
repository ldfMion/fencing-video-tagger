import assert from "node:assert/strict";
import test from "node:test";
import { CURRENT_SCHEMA_VERSION } from "../lib/database-models";
import { exportSessionsToJson } from "../lib/session-export";
import {
  createSessionRecord,
  createTagRecord,
  parseStoredSessionsFromRaw,
} from "../lib/session-service";
import { VideoSessionSchema } from "../lib/types";

const baseSession = {
  id: "bout-1",
  lastModified: 1,
};

test("new bouts explicitly use failure classification version 3", () => {
  const session = createSessionRecord({}, { now: 1, sessionId: "bout-1" });
  assert.equal(session.failureClassificationVersion, 3);
});

test("missing bout classification versions remain version 1", () => {
  const session = VideoSessionSchema.parse({ ...baseSession, tags: [] });
  assert.equal(session.failureClassificationVersion, 1);
});

test("version 1 preserves legacy classifications and rejects version 2 fields", () => {
  assert.equal(
    VideoSessionSchema.parse({
      ...baseSession,
      tags: [
        { id: "tag-1", createdAt: 1, comment: "", mistake: "tactical" },
      ],
    }).tags[0].mistake,
    "tactical",
  );

  assert.equal(
    VideoSessionSchema.safeParse({
      ...baseSession,
      tags: [
        { id: "tag-1", createdAt: 1, comment: "", failureMode: "distance" },
      ],
    }).success,
    false,
  );
});

test("version 2 accepts a failure mode and cause but rejects legacy mistakes", () => {
  const parsed = VideoSessionSchema.parse({
    ...baseSession,
    failureClassificationVersion: 2,
    tags: [
      {
        id: "tag-1",
        createdAt: 1,
        comment: "Repeated an attack from too far away",
        failureMode: "distance",
        failureCause: "discipline",
      },
    ],
  });
  assert.equal(parsed.tags[0].failureMode, "distance");
  assert.equal(parsed.tags[0].failureCause, "discipline");

  assert.equal(
    VideoSessionSchema.safeParse({
      ...baseSession,
      failureClassificationVersion: 2,
      tags: [
        { id: "tag-1", createdAt: 1, comment: "", mistake: "execution" },
      ],
    }).success,
    false,
  );
});

test("version 3 accepts forced/unforced errors and rejects older classifications", () => {
  const parsed = VideoSessionSchema.parse({
    ...baseSession,
    failureClassificationVersion: 3,
    tags: [
      { id: "tag-1", createdAt: 1, comment: "", errorType: "forced" },
      { id: "tag-2", createdAt: 2, comment: "", errorType: "unforced" },
    ],
  });
  assert.deepEqual(
    parsed.tags.map((tag) => tag.errorType),
    ["forced", "unforced"],
  );

  for (const legacyFields of [
    { mistake: "tactical" },
    { failureMode: "timing" },
  ]) {
    assert.equal(
      VideoSessionSchema.safeParse({
        ...baseSession,
        failureClassificationVersion: 3,
        tags: [{ id: "tag-1", createdAt: 1, comment: "", ...legacyFields }],
      }).success,
      false,
    );
  }
});

test("versions 1 and 2 reject forced/unforced errors", () => {
  for (const failureClassificationVersion of [1, 2]) {
    assert.equal(
      VideoSessionSchema.safeParse({
        ...baseSession,
        failureClassificationVersion,
        tags: [{ id: "tag-1", createdAt: 1, comment: "", errorType: "forced" }],
      }).success,
      false,
    );
  }
});

test("adding a tag enforces the bout's classification version", () => {
  const session = createSessionRecord({}, { now: 1, sessionId: "bout-1" });
  assert.equal(
    createTagRecord({ comment: "", errorType: "unforced" }, session).errorType,
    "unforced",
  );
  assert.throws(
    () => createTagRecord({ comment: "", failureMode: "distance" }, session),
    /Version 3 bouts cannot contain version 2/,
  );
});

test("a cause cannot be stored without a failure mode", () => {
  assert.equal(
    VideoSessionSchema.safeParse({
      ...baseSession,
      failureClassificationVersion: 2,
      tags: [
        { id: "tag-1", createdAt: 1, comment: "", failureCause: "lapse" },
      ],
    }).success,
    false,
  );
});

test("JSON import and export preserve each bout's classification version", () => {
  const sessions = [
    VideoSessionSchema.parse({ ...baseSession, tags: [] }),
    VideoSessionSchema.parse({
      ...baseSession,
      id: "bout-2",
      failureClassificationVersion: 2,
      tags: [],
    }),
    VideoSessionSchema.parse({
      ...baseSession,
      id: "bout-3",
      failureClassificationVersion: 3,
      tags: [{ id: "tag-1", createdAt: 1, comment: "", errorType: "forced" }],
    }),
  ];
  const exported = JSON.parse(exportSessionsToJson(sessions));
  const reparsed = parseStoredSessionsFromRaw(exported);

  assert.equal(exported.version, CURRENT_SCHEMA_VERSION);
  assert.deepEqual(
    reparsed.sessions.map((session) => session.failureClassificationVersion),
    [1, 2, 3],
  );
  assert.equal(reparsed.sessions[2].tags[0].errorType, "forced");
});
