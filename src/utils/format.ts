import type { DownloadCategory, DownloadSegment } from "../types";

export function formatBytes(bytes: number, decimals = 1): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "0 B";
  const k = 1024;
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(
    units.length - 1,
    Math.floor(Math.log(bytes) / Math.log(k))
  );
  const val = bytes / Math.pow(k, i);
  return `${val.toFixed(i === 0 ? 0 : decimals)} ${units[i]}`;
}

export function formatSpeed(bps: number): string {
  if (!Number.isFinite(bps) || bps <= 0) return "—";
  return `${formatBytes(bps, bps >= 10 * 1024 * 1024 ? 1 : 2)}/s`;
}

export function formatEta(remainingBytes: number, speedBps: number): string {
  if (remainingBytes <= 0) return "Done";
  if (!Number.isFinite(speedBps) || speedBps <= 0) return "—";
  const secs = Math.ceil(remainingBytes / speedBps);
  if (secs < 60) return `${secs}s`;
  const mins = Math.floor(secs / 60);
  const remSecs = secs % 60;
  if (mins < 60) return `${mins}m ${remSecs}s`;
  const hrs = Math.floor(mins / 60);
  const remMins = mins % 60;
  return `${hrs}h ${remMins}m`;
}

export function formatDuration(secs: number | null | undefined): string {
  if (!secs || secs <= 0) return "";
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = Math.floor(secs % 60);
  if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  return `${m}:${String(s).padStart(2, "0")}`;
}

export function parseSegments(json: string): DownloadSegment[] {
  try {
    const parsed = JSON.parse(json);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function isInstagramReelUrl(url: string): boolean {
  const lower = url.trim().toLowerCase();
  return /instagram\.com\/(reel|reels|p)\//i.test(lower);
}

export function isVideoPlatformUrl(url: string): boolean {
  const lower = url.trim().toLowerCase();
  return (
    isInstagramReelUrl(lower) ||
    /youtube\.com\/(watch|shorts|live)|youtu\.be\/|vimeo\.com\/|dailymotion\.com\/|twitch\.tv\/|tiktok\.com\/|x\.com\/.+\/status|twitter\.com\/.+\/status|soundcloud\.com\//i.test(
      lower
    )
  );
}

export function isTorrentSource(url: string): boolean {
  const lower = url.trim().toLowerCase();
  return lower.startsWith("magnet:") || lower.endsWith(".torrent");
}

export function inferCategoryFromUrl(url: string): DownloadCategory {
  const lower = url.trim().toLowerCase();
  if (isTorrentSource(lower)) return "torrents";
  if (
    isVideoPlatformUrl(lower) ||
    /\.(mp4|mkv|webm|mov|avi)(\?|$)/i.test(lower)
  ) {
    return "videos";
  }
  return "general";
}

export function inferFilenameFromUrl(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (trimmed.toLowerCase().startsWith("magnet:")) {
    const match = trimmed.match(/[?&]dn=([^&]+)/i);
    if (match?.[1]) {
      return decodeURIComponent(match[1].replace(/\+/g, " "));
    }
    return "torrent-download";
  }
  if (trimmed.toLowerCase().endsWith(".torrent")) {
    const tail = trimmed.split(/[\\/]/).pop();
    return tail ? tail.replace(/\.torrent$/i, "") : "torrent-download";
  }
  try {
    const parsed = new URL(trimmed);
    const last = parsed.pathname.split("/").filter(Boolean).pop();
    if (last && last.includes(".")) {
      return decodeURIComponent(last);
    }
    if (isVideoPlatformUrl(trimmed)) return "video-download.mp4";
    if (last) return `${decodeURIComponent(last)}.bin`;
    return `${parsed.hostname.replace(/^www\./, "")}-download.bin`;
  } catch {
    const tail = trimmed.split(/[\\/]/).filter(Boolean).pop();
    return tail || "download.bin";
  }
}

export function extractHost(url: string): string {
  const trimmed = url.trim();
  if (trimmed.toLowerCase().startsWith("magnet:")) return "BitTorrent Magnet";
  if (trimmed.toLowerCase().endsWith(".torrent")) return "Local .torrent";
  try {
    return new URL(trimmed).hostname.replace(/^www\./, "");
  } catch {
    return "Direct Link";
  }
}

export function getExtension(filename: string): string {
  const idx = filename.lastIndexOf(".");
  if (idx === -1 || idx === filename.length - 1) return "";
  return filename.slice(idx + 1).toLowerCase();
}
