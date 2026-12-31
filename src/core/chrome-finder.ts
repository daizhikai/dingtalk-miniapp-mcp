import fs from 'node:fs/promises';

const MAC_CHROME_PATHS = [
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/Applications/Google Chrome Canary.app/Contents/MacOS/Google Chrome Canary',
  '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
];

const LINUX_CHROME_PATHS = [
  '/usr/bin/google-chrome',
  '/usr/bin/google-chrome-stable',
  '/usr/bin/chromium',
  '/usr/bin/chromium-browser',
];

const WIN_CHROME_PATHS = [
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
];

async function isAccessible(p: string): Promise<boolean> {
  try {
    await fs.access(p);
    return true;
  } catch {
    return false;
  }
}

export async function findChromeExecutable(
  explicitPath?: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
): Promise<string | undefined> {
  const priorityCandidates = [explicitPath, env.CHROME_PATH].filter(
    (p): p is string => typeof p === 'string' && p.trim().length > 0,
  );
  for (const candidate of priorityCandidates) {
    if (await isAccessible(candidate.trim())) {
      return candidate.trim();
    }
  }

  const defaults =
    platform === 'darwin'
      ? MAC_CHROME_PATHS
      : platform === 'win32'
        ? WIN_CHROME_PATHS
        : LINUX_CHROME_PATHS;

  for (const candidate of defaults) {
    if (await isAccessible(candidate)) {
      return candidate;
    }
  }

  return undefined;
}
