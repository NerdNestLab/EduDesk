import { describe, expect, it } from "vitest";
import { defaultGrant, methodLabel, OPT_IN, pageUrl, parseRequest, PERMISSION_INFO, trustInfo } from "./logic";
import type { PluginPreview } from "./types";

const preview = (over: Partial<PluginPreview> = {}): PluginPreview => ({
  id: "org.example.wc", name: "Word count", version: "1.0.0", description: "", author: "", homepage: null,
  pageTitle: "Word count", permissions: ["courses:read", "lessons:read", "lessons:write"], trust: "signed",
  fingerprint: "abcd", publisher: null, source: "file", fileName: "wc.edplugin", files: 3, bytes: 100, skipped: [],
  installed: null, newPermissions: [], blocked: null, warnings: [], ...over,
});

describe("plugin requests", () => {
  it("accepts well-formed requests only", () => {
    expect(parseRequest({ edudesk: 1, id: 3, method: "courses.list", params: {} })).toEqual({ id: 3, method: "courses.list", params: {} });
    expect(parseRequest({ edudesk: 1, id: "a", method: "storage.get" })).toEqual({ id: "a", method: "storage.get", params: {} });
    for (const bad of [
      null, "courses.list", [1], { id: 1, method: "courses.list" }, { edudesk: 2, id: 1, method: "courses.list" },
      { edudesk: 1, id: -1, method: "courses.list" }, { edudesk: 1, id: 1.5, method: "courses.list" },
      { edudesk: 1, id: {}, method: "courses.list" }, { edudesk: 1, id: 1, method: "../x" }, { edudesk: 1, id: 1, method: "list" },
      { edudesk: 1, id: 1, method: "courses.list", params: [1] }, { edudesk: 1, id: 1, method: "courses.list", params: "x" },
      { edudesk: 1, id: 1, method: "storage.set", params: { value: "x".repeat(300 * 1024) } },
    ]) {
      expect(parseRequest(bad), JSON.stringify(bad)?.slice(0, 80)).toBeNull();
    }
  });

  it("refuses parameters that cannot be measured", () => {
    const loop: Record<string, unknown> = {};
    loop.self = loop;
    expect(parseRequest({ edudesk: 1, id: 1, method: "storage.set", params: loop })).toBeNull();
  });
});

describe("permissions", () => {
  it("describes every permission the host knows", () => {
    // Must match PERMISSIONS in src-tauri/src/plugins/mod.rs.
    expect(Object.keys(PERMISSION_INFO).sort()).toEqual(["courses:read", "lessons:read", "lessons:write", "notifications", "storage"]);
    for (const p of OPT_IN) expect(PERMISSION_INFO[p]).toBeDefined();
  });

  it("leaves adding lessons unticked, and keeps what an update had", () => {
    expect(defaultGrant(preview())).toEqual(["courses:read", "lessons:read"]);
    const update = preview({
      permissions: ["courses:read", "lessons:read", "storage"],
      installed: { version: "0.9.0", granted: ["courses:read"], trust: "signed" },
      newPermissions: ["storage"],
    });
    expect(defaultGrant(update)).toEqual(["courses:read"]);
  });

  it("labels trust and requests in plain words", () => {
    expect(trustInfo("unsigned").tone).toBe("warning");
    expect(trustInfo("verified", "EduDesk").label).toBe("Verified: EduDesk");
    expect(methodLabel("lessons.create")).toBe("Added a draft lesson");
    expect(methodLabel("something.new")).toBe("something.new");
  });
});

describe("plugin pages", () => {
  it("are addressed under the plugin's own folder", () => {
    expect(pageUrl("http://edplugin.localhost/", { id: "org.example.wc", entry: "pages/index.html" }))
      .toBe("http://edplugin.localhost/org.example.wc/pages/index.html");
  });
});
