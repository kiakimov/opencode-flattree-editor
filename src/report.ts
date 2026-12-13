// The block of facts a bug report needs.
//
// Copy diagnostics gives the text to the user, who pastes it into a report.
// Pure on purpose: the window builds it and a test can check it without a
// host or a clipboard.

export type ReportFacts = Record<string, string | number | boolean>;

export type ReportInput = {
  version: string;
  contract: string;
  platform: string;
  userAgent: string;
  facts: ReportFacts;
};

/** `key value` lines, in the order given, so a report reads like a form. */
export function formatReport(input: ReportInput): string {
  const lines = [
    `opencode-flattree-editor ${input.version}`,
    `contract ${input.contract}`,
    `platform ${input.platform || "unknown"}`,
  ];
  for (const [key, value] of Object.entries(input.facts)) {
    const text = String(value).trim();
    lines.push(`${key} ${text || "(empty)"}`);
  }
  lines.push(`user agent ${input.userAgent}`);
  return lines.join("\n");
}
