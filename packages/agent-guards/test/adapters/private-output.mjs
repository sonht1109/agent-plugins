// Synthetic examples shared by the adapter tests.
// Exercise plain command output as well as serialized data. Only the compound
// field should create a mapping in this line.
export const labels = "key=ordinary-application-identifier token=ordinary-parser-symbol-name event.key=ordinary-property-name";
export const mixedAssignments = labels + " access_token=" + "example-credential-fixture";

export const labelOutput = JSON.stringify([
  { key: "ordinary-application-identifier", token: "ordinary-token-label-for-display" },
  { "event.key": "ordinary-application-identifier", "event.token": "ordinary-token-label-for-display" },
  { key: "telemetry.sdk.version", value: "1.2" },
  { value: "demo", key: "db.connection_string" },
]);

export const privateOutput = [
  [
    JSON.stringify([["__SECRET", "TEST", "0123456789ab__"].join("_"), "fixture", 1234]),
    "[SecretMask session data omitted]",
  ],
  [
    JSON.stringify({ patterns: { exclude: ["fixture-exclusion"] }, enabled: true }),
    "[SecretMask config omitted]",
  ],
  [
    JSON.stringify({ format: "agent-guards/secretmask-session", v: 2, payload: "smk2d_" + "a".repeat(60) }),
    "[SecretMask session data omitted]",
  ],
  [
    JSON.stringify({ entries: [[["__SECRET", "TEST", "0123456789ab__"].join("_"), "fixture", 1234]], secret: Buffer.alloc(32).toString("base64"), v: 1 }),
    "[SecretMask session data omitted]",
  ],
];

// OpenCode Read prefixes each returned line with its one-based number.
export const numberedOutput = privateOutput.map(([json, notice]) => {
  const text = JSON.stringify(JSON.parse(json), null, 2).split("\n")
    .map((line, index) => (index + 1) + ": " + line).join("\n");
  return ["Read file fixture.json\n" + text + "\nend", "Read file fixture.json\n1: " + notice + "\nend"];
});
