// Application messages can contain arbitrary response data. Keep only known
// diagnostic categories. This function is also serialized into the log bridge.
export function diagnosticLabel(message: string) {
  const match = message.match(
    /\b(TypeError|ReferenceError|RangeError|SyntaxError|Unhandled|TimeoutError|NetworkError|ECONNREFUSED|ETIMEDOUT|Error|Warning|UnhandledPromiseRejection|Failed to compile|Module build failed)\b/,
  );
  return match ? match[1] : '[message omitted]';
}

export function isDiagnosticKeyword(value: string) {
  return diagnosticLabel(value) === value && value !== '[message omitted]';
}
