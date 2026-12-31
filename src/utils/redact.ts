export function maskSecret(secret: string): string {
  const trimmed = secret.trim();
  if (trimmed.length <= 4) {
    return '****';
  }
  return `****${trimmed.slice(-4)}`;
}

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function redactText(text: string, explicitSecrets: string[] = []): string {
  let result = text;

  for (const secret of explicitSecrets) {
    if (!secret || secret.length < 4) continue;
    result = result.replace(new RegExp(escapeRegExp(secret), 'g'), maskSecret(secret));
  }

  // CLI flag forms: --token value or --token=value
  result = result.replace(/(--token(?:=|\s+))([^\s"'&]+)/gi, (_m, prefix: string, val: string) => {
    return `${prefix}${maskSecret(val)}`;
  });

  // Query or key=value forms: token=value
  result = result.replace(/(\btoken=)([^\s"'&;]+)/gi, (_m, prefix: string, val: string) => {
    return `${prefix}${maskSecret(val)}`;
  });

  // JSON key forms: "token": "value"
  result = result.replace(/("token"\s*:\s*")([^"]+)(")/gi, (_m, p1: string, val: string, p3: string) => {
    return `${p1}${maskSecret(val)}${p3}`;
  });

  // Header forms: X-Bridge-Token: value
  result = result.replace(/(X-Bridge-Token\s*:\s*)([^\s"',}]+)/gi, (_m, prefix: string, val: string) => {
    return `${prefix}${maskSecret(val)}`;
  });

  return result;
}

export function redactObject<T>(value: T, explicitSecrets: string[] = []): T {
  if (typeof value === 'string') {
    return redactText(value, explicitSecrets) as unknown as T;
  }
  if (Array.isArray(value)) {
    return value.map((item) => redactObject(item, explicitSecrets)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (k.toLowerCase() === 'token' && typeof v === 'string') {
        out[k] = maskSecret(v);
      } else {
        out[k] = redactObject(v, explicitSecrets);
      }
    }
    return out as T;
  }
  return value;
}
