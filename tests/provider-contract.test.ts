import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it, vi } from "vitest";
import BridgeQQPlugin, { qqBridgeProvider } from "../src/index.ts";
import { MASKED_SECRET } from "../src/runtime-helpers.ts";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

describe("qqBridgeProvider contract", () => {
  it("declares required bridge metadata and secret config schema", () => {
    expect(qqBridgeProvider.id).toBe("qq");
    expect(qqBridgeProvider.connectionMode).toBe("websocket");
    expect(qqBridgeProvider.configSchema.map((f) => f.key)).toEqual(["appID", "appSecret"]);
    expect(qqBridgeProvider.configSchema[1]?.type).toBe("secret");
    expect(qqBridgeProvider.ownerSessionKey("u123", "katsura")).toBe("qq_dm_u123@katsura");
  });

  it("preserves existing secret when incoming config carries masked placeholder", () => {
    const normalized = qqBridgeProvider.normalizeConfig(
      { enabled: true, appID: "10001", appSecret: MASKED_SECRET },
      { appSecret: "real-secret-value" },
    );
    expect(normalized.appSecret).toBe("real-secret-value");
    expect(normalized.token).toBeUndefined();

    const meta = qqBridgeProvider.extractStatusMeta(normalized);
    expect(meta).toEqual({
      configured: true,
      appID: "10001",
      appSecret: MASKED_SECRET,
      hasAppSecret: true,
    });
  });

  it("registers and unregisters provider via EventBus during plugin lifecycle", async () => {
    const requests: Array<{ event: string; payload: unknown }> = [];
    const disposables: Array<() => void> = [];

    const plugin = new BridgeQQPlugin();
    plugin.ctx = {
      bus: {
        request: vi.fn(async (event: string, payload: unknown) => {
          requests.push({ event, payload });
          return { ok: true };
        }),
      },
      log: { warn: vi.fn() },
    };
    plugin.register = (fn: () => void) => disposables.push(fn);

    await plugin.onload();
    expect(requests).toHaveLength(1);
    expect(requests[0].event).toBe("bridge:register-provider");
    expect((requests[0].payload as any).provider.id).toBe("qq");

    expect(disposables).toHaveLength(1);
    disposables[0]();
    expect(requests).toHaveLength(2);
    expect(requests[1]).toEqual({
      event: "bridge:unregister-provider",
      payload: { platformId: "qq" },
    });
  });

  it("handles PLUGIN_CAPABILITY_NOT_GRANTED gracefully on first install under Protocol 1.1 Default Deny", async () => {
    const disposables: Array<() => void> = [];
    const infoLog = vi.fn();

    const plugin = new BridgeQQPlugin();
    plugin.ctx = {
      bus: {
        request: vi.fn(async () => {
          const err = new Error('Plugin "bridge-qq" is not granted "app/bridge.provide"') as Error & { code?: string };
          err.code = "PLUGIN_CAPABILITY_NOT_GRANTED";
          throw err;
        }),
      },
      log: { info: infoLog, warn: vi.fn() },
    };
    plugin.register = (fn: () => void) => disposables.push(fn);

    await expect(plugin.onload()).resolves.toBeUndefined();
    expect(infoLog).toHaveBeenCalledTimes(1);
    expect(disposables).toHaveLength(0);
  });

  it("declares a valid Plugin Protocol 1.1 manifest with app/bridge.provide", () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf-8"));
    expect(manifest.manifestVersion).toBe("1.1");
    expect(manifest.id).toBe("bridge-qq");
    expect(manifest.entry).toBe("index.js");
    expect(manifest.execution).toBe("in-process");
    expect(manifest.capabilities).toEqual(["app/bridge.provide"]);
    expect(manifest.activation).toEqual({ mode: "on-startup" });
    expect(manifest.trust).toBeUndefined();
  });
});
