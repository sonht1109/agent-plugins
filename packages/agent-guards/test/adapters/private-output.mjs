// Synthetic examples shared by the adapter tests.
export const privateOutput = [
  [
    JSON.stringify({ patterns: { exclude: ["fixture-exclusion"] }, enabled: true }),
    "[SecretMask config omitted]",
  ],
  [
    JSON.stringify({ entries: [], secret: Buffer.alloc(32).toString("base64"), v: 1 }),
    "[SecretMask session data omitted]",
  ],
];

// OpenCode Read prefixes each returned line with its one-based number.
export const numberedOutput = privateOutput.map(([json, notice]) => {
  const text = JSON.stringify(JSON.parse(json), null, 2).split("\n")
    .map((line, index) => (index + 1) + ": " + line).join("\n");
  return ["Read file fixture.json\n" + text + "\nend", "Read file fixture.json\n1: " + notice + "\nend"];
});
