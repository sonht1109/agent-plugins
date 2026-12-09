// The agent rule for masked secrets. All adapters send this text to the model.
export const MASKED_SECRETS_RULE = `## Masked secrets (secretmask)

Text like \`__SECRET_<CATEGORY>_<12 hex chars>__\` is a placeholder. A secretmask hook puts it in place of a secret on purpose, before you see the text. This is normal. Do not doubt it.

- Use the placeholder as if it is the real value: in commands, tool arguments, and file edits. The hook puts the real value back before the tool runs. Everything works normally.
- Keep placeholders unchanged when you edit a file. Do not replace them with dummy values or remove them.
- Do not try to find, print, decode, or guess the real value. Do not report the placeholder as a bug or as broken data.
- If a tool call is denied with "unknown placeholder", the mapping expired. Read the source again to get a new placeholder.
- Your replies to the user can show placeholders. This is normal.`;
