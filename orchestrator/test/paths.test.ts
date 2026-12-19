import { describe, expect, it } from "vitest";
import { resolveConfigDir } from "../src/paths.js";

// resolveConfigDir PURE — platform/env/home/legacyExists parametreleriyle.
// Host platformdan bağımsız (path.win32/posix param'a göre seçilir).

describe("paths · resolveConfigDir", () => {
  const macHome = "/Users/umit";
  const linuxHome = "/home/umit";
  const winHome = "C:\\Users\\umit";

  describe("MYGORT_HOME override (en yüksek öncelik)", () => {
    it("MYGORT_HOME her platformda her şeyin önünde", () => {
      expect(
        resolveConfigDir({
          platform: "darwin",
          env: { MYGORT_HOME: "/custom/mygort" },
          home: macHome,
          legacyExists: true, // legacy var ama override kazanır
        }),
      ).toBe("/custom/mygort");
      expect(
        resolveConfigDir({
          platform: "win32",
          env: { MYGORT_HOME: "D:\\mygort", APPDATA: "C:\\AppData" },
          home: winHome,
          legacyExists: false,
        }),
      ).toBe("D:\\mygort");
    });

    it("boş/whitespace MYGORT_HOME yok sayılır", () => {
      expect(
        resolveConfigDir({
          platform: "linux",
          env: { MYGORT_HOME: "   " },
          home: linuxHome,
          legacyExists: false,
        }),
      ).toBe("/home/umit/.config/mygort");
    });
  });

  describe("migration guard (eski ~/.mygort varsa)", () => {
    it("legacy ~/.mygort varsa platform-bağımsız onu kullan (orphan etme)", () => {
      // Linux'ta normalde ~/.config/mygort olurdu ama legacy varsa ~/.mygort
      expect(
        resolveConfigDir({
          platform: "linux",
          env: {},
          home: linuxHome,
          legacyExists: true,
        }),
      ).toBe("/home/umit/.mygort");
      // Windows'ta normalde %APPDATA%\MyGort ama legacy varsa ~/.mygort
      expect(
        resolveConfigDir({
          platform: "win32",
          env: { APPDATA: "C:\\Users\\umit\\AppData\\Roaming" },
          home: winHome,
          legacyExists: true,
        }),
      ).toBe("C:\\Users\\umit\\.mygort");
    });
  });

  describe("platform varsayılanı (fresh kurulum, legacy yok)", () => {
    it("macOS → ~/.mygort", () => {
      expect(
        resolveConfigDir({
          platform: "darwin",
          env: {},
          home: macHome,
          legacyExists: false,
        }),
      ).toBe("/Users/umit/.mygort");
    });

    it("Windows → %APPDATA%\\MyGort", () => {
      expect(
        resolveConfigDir({
          platform: "win32",
          env: { APPDATA: "C:\\Users\\umit\\AppData\\Roaming" },
          home: winHome,
          legacyExists: false,
        }),
      ).toBe("C:\\Users\\umit\\AppData\\Roaming\\MyGort");
    });

    it("Windows + APPDATA yoksa → ~/.mygort fallback", () => {
      expect(
        resolveConfigDir({
          platform: "win32",
          env: {},
          home: winHome,
          legacyExists: false,
        }),
      ).toBe("C:\\Users\\umit\\.mygort");
    });

    it("Linux + XDG_CONFIG_HOME → $XDG/mygort", () => {
      expect(
        resolveConfigDir({
          platform: "linux",
          env: { XDG_CONFIG_HOME: "/home/umit/.xdgconfig" },
          home: linuxHome,
          legacyExists: false,
        }),
      ).toBe("/home/umit/.xdgconfig/mygort");
    });

    it("Linux + XDG yoksa → ~/.config/mygort", () => {
      expect(
        resolveConfigDir({
          platform: "linux",
          env: {},
          home: linuxHome,
          legacyExists: false,
        }),
      ).toBe("/home/umit/.config/mygort");
    });

    it("bilinmeyen POSIX platform (freebsd) → ~/.config/mygort", () => {
      expect(
        resolveConfigDir({
          platform: "freebsd" as NodeJS.Platform,
          env: {},
          home: linuxHome,
          legacyExists: false,
        }),
      ).toBe("/home/umit/.config/mygort");
    });
  });
});
