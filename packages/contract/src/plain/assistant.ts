// What the one Questions → Answers path may read or return, shared by its schema and limits.
export const assistantProtocol = {
  questionMost: 4_000,
  roundsMost: 4,
  requestBytes: 2 * 1024 * 1024,
  responseBytes: 2 * 1024 * 1024,
  toolResultChars: 50_000,
  answerChars: 100_000,
} as const;
