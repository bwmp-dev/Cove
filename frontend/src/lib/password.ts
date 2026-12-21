function lengthIssue(password: string) {
  const size = new TextEncoder().encode(password).length;
  if (size < 16) return "Use a longer password.";
  if (size > 72) return "Shorten this password. Some characters take more space.";
  return null;
}

export function passwordHint(password: string) {
  if (!password) return "Use 16 to 72 standard ASCII characters. Other characters can change these limits.";
  const count = Array.from(password).length;
  return `${count} ${count === 1 ? "character" : "characters"}. ${lengthIssue(password) ?? "Length accepted."}`;
}

export function passwordError(password: string, confirmation: string) {
  if (password !== confirmation) return "The passwords do not match.";
  return lengthIssue(password);
}
