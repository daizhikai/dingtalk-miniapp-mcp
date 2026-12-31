import crypto from 'node:crypto';
import path from 'node:path';
import type { DevSessionHandle, MinidevAdapter } from '../adapters/types.js';

export interface SessionInfo {
  sessionId: string;
  projectPath: string;
  startedAt: string;
  status: 'running' | 'stopped' | 'error';
  update?: import('./build-progress.js').BuildStatus;
  lastBuildStatus: string;
}

export class SessionManager {
  private readonly minidev: MinidevAdapter;
  private readonly sessions = new Map<string, DevSessionHandle>();

  constructor(minidev: MinidevAdapter) {
    this.minidev = minidev;
  }

  async start(rawProjectPath: string): Promise<{ reused: boolean; session: SessionInfo }> {
    const projectPath = path.resolve(rawProjectPath);
    const existing = this.sessions.get(projectPath);
    if (existing && existing.getStatus().status === 'running') {
      return { reused: true, session: this.toInfo(existing) };
    }

    const sessionId = `dev-${crypto.randomBytes(4).toString('hex')}`;
    const handle = await this.minidev.startDevServer(projectPath, sessionId);
    this.sessions.set(projectPath, handle);
    return { reused: false, session: this.toInfo(handle) };
  }

  async stop(rawProjectPath?: string): Promise<string[]> {
    if (rawProjectPath) {
      const projectPath = path.resolve(rawProjectPath);
      const handle = this.sessions.get(projectPath);
      if (!handle) return [];
      await handle.stop();
      this.sessions.delete(projectPath);
      return [handle.sessionId];
    }

    const stopped: string[] = [];
    for (const [key, handle] of this.sessions.entries()) {
      await handle.stop();
      stopped.push(handle.sessionId);
      this.sessions.delete(key);
    }
    return stopped;
  }

  list(): SessionInfo[] {
    return Array.from(this.sessions.values()).map((h) => this.toInfo(h));
  }

  async shutdownAll(): Promise<void> {
    await this.stop();
  }

  private toInfo(handle: DevSessionHandle): SessionInfo {
    const st = handle.getStatus();
    return {
      sessionId: handle.sessionId,
      projectPath: handle.projectPath,
      startedAt: handle.startedAt,
      status: st.status,
      lastBuildStatus: st.lastBuildStatus,
      update: st.update,
    };
  }
}
