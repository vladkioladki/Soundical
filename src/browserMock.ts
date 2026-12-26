import type {
  LyricsResult,
  PlaybackState,
  Release,
  ReleaseDetail,
  RepeatMode,
  Shelf,
  Sticker,
  Track,
} from "./types";

// Dev/browser-only preview data (never loaded in Tauri) mirroring the reference shelf,
// Cover Flow, and Now Playing synced lyrics views alongside the user's real local albums.

function svgArt(
  bgA: string,
  bgB: string,
  accent: string,
  title: string,
  artist: string,
  motif: "horizon" | "orb" | "stripe" | "diamond" | "arch" | "grid" | "split" | "ring"
): string {
  const esc = (s: string) =>
    s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const safeTitle = esc(title.length > 22 ? title.slice(0, 21) + "…" : title);
  const safeArtist = esc(artist.toUpperCase());

  let shape = "";
  switch (motif) {
    case "orb":
      shape = `<circle cx="200" cy="215" r="108" fill="${accent}" opacity="0.92"/><circle cx="200" cy="215" r="64" fill="${bgA}" opacity="0.72"/><rect x="0" y="250" width="400" height="150" fill="${bgB}" opacity="0.55"/>`;
      break;
    case "horizon":
      shape = `<rect x="0" y="210" width="400" height="190" fill="${accent}" opacity="0.65"/><ellipse cx="200" cy="210" rx="145" ry="26" fill="#fff" opacity="0.18"/><circle cx="200" cy="145" r="62" fill="#fff" opacity="0.82"/>`;
      break;
    case "stripe":
      shape = `<rect x="38" y="0" width="66" height="400" fill="${accent}" opacity="0.88"/><rect x="132" y="0" width="38" height="400" fill="#fff" opacity="0.22"/><rect x="242" y="120" width="120" height="240" rx="14" fill="${accent}" opacity="0.55"/>`;
      break;
    case "diamond":
      shape = `<polygon points="200,72 328,200 200,328 72,200" fill="${accent}" opacity="0.85"/><polygon points="200,126 274,200 200,274 126,200" fill="${bgA}" opacity="0.78"/><circle cx="200" cy="200" r="24" fill="#fff" opacity="0.88"/>`;
      break;
    case "arch":
      shape = `<path d="M90 400 V190 A110 110 0 0 1 310 190 V400 Z" fill="${accent}" opacity="0.86"/><path d="M145 400 V215 A55 55 0 0 1 255 215 V400 Z" fill="${bgB}" opacity="0.86"/>`;
      break;
    case "grid":
      shape = `<rect x="44" y="140" width="76" height="76" fill="${accent}"/><rect x="162" y="140" width="76" height="76" fill="#fff" opacity="0.24"/><rect x="280" y="140" width="76" height="76" fill="${accent}" opacity="0.65"/><rect x="44" y="252" width="194" height="104" fill="#fff" opacity="0.14"/><rect x="280" y="252" width="76" height="104" fill="${accent}" opacity="0.85"/>`;
      break;
    case "split":
      shape = `<path d="M0 0 H400 V180 Q200 260 0 180 Z" fill="${accent}" opacity="0.9"/><circle cx="200" cy="255" r="88" fill="${accent}" opacity="0.28"/><circle cx="200" cy="255" r="42" fill="#fff" opacity="0.14"/>`;
      break;
    case "ring":
      shape = `<circle cx="200" cy="210" r="126" fill="none" stroke="${accent}" stroke-width="34" opacity="0.88"/><circle cx="200" cy="210" r="58" fill="${bgB}"/><circle cx="200" cy="210" r="24" fill="#fff" opacity="0.85"/>`;
      break;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="400" viewBox="0 0 400 400"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${bgA}"/><stop offset="100%" stop-color="${bgB}"/></linearGradient></defs><rect width="400" height="400" fill="url(#g)"/>${shape}<text x="26" y="46" font-family="Inter,system-ui,sans-serif" font-size="14" font-weight="700" letter-spacing="2.2" fill="#fff" opacity="0.78">${safeArtist}</text><text x="26" y="370" font-family="Inter,system-ui,sans-serif" font-size="28" font-weight="800" fill="#fff">${safeTitle}</text></svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

let shelves: Shelf[] = [];

let stickers: Sticker[] = [
  { id: "stk-fav", label: "FAVORITE", color_hex: "#e05a2b", style: "pill" },
  { id: "stk-hype", label: "ESSENTIAL", color_hex: "#2a9d8f", style: "hype" },
  { id: "stk-hires", label: "24-BIT", color_hex: "#7aa2f7", style: "tape" },
  { id: "stk-deluxe", label: "DELUXE", color_hex: "#cba6f7", style: "round" },
  { id: "stk-late", label: "LATE NIGHT", color_hex: "#eb6f92", style: "pill" },
];

const mockSettingsMap = new Map<string, string>();
const SETTINGS_LS_PREFIX = "soundical_mock_setting:";
let mockLibraryFolders: string[] = [
  "/home/vladki/Desktop/Stuff/AI/Soundical/Music",
  "/home/vladki/Music/VinylRips",
];
let mockIgnoredFolders: string[] = [];
let mockDspConfig = {
  eq_enabled: false,
  eq_mode: "8band",
  preamp_db: 0,
  eq_bands: [60, 170, 310, 600, 1000, 3000, 6000, 12000].map((f) => ({
    filter_type: "peaking",
    freq_hz: f,
    gain_db: 0,
    q: 1.4,
  })),
  varispeed_enabled: false,
  varispeed: 1.0,
  reverb_enabled: false,
  reverb_preset: "hall",
  reverb_mix: 0.28,
  reverb_decay: 0.65,
  reverb_damping: 0.45,
  crossfade_sec: 0,
};

let releases: Release[] = [
  {
    id: "rel-ctrl",
    title: "Ctrl",
    artist: "SZA",
    edition: null,
    year: 2019,
    media_type: "cd",
    parent_boxset_id: null,
    shelf_id: "shelf-heavy",
    sort_order: 0,
    custom_extras_json: null,
    cover_path: svgArt("#a8e2dd", "#468983", "#d7f4f0", "Ctrl", "SZA", "horizon"),
    rating: 5,
    track_count: 8,
    total_duration_ms: 1_940_000,
    stickers: [],
  },
  {
    id: "rel-folklore",
    title: "folklore",
    artist: "Taylor Swift",
    edition: null,
    year: 2020,
    media_type: "cd",
    parent_boxset_id: null,
    shelf_id: "shelf-weekend",
    sort_order: 1,
    custom_extras_json: null,
    cover_path: svgArt("#d9cfc3", "#7b7269", "#f4eee8", "folklore", "Taylor Swift", "stripe"),
    rating: 5,
    track_count: 8,
    total_duration_ms: 2_120_000,
    stickers: [],
  },
  {
    id: "rel-rainbows",
    title: "In Rainbows",
    artist: "Radiohead",
    edition: null,
    year: 2020,
    media_type: "cd",
    parent_boxset_id: null,
    shelf_id: "shelf-heavy",
    sort_order: 2,
    custom_extras_json: null,
    cover_path: svgArt("#d84315", "#6a1808", "#ffb300", "In Rainbows", "Radiohead", "grid"),
    rating: 5,
    track_count: 8,
    total_duration_ms: 2_240_000,
    stickers: [
      {
        sticker_id: "stk-hype",
        label: "ESSENTIAL",
        color_hex: "#2a9d8f",
        style: "hype",
        pos_x: 0.72,
        pos_y: 0.14,
        rotation_deg: -4,
      },
    ],
  },
  {
    id: "rel-fantasy",
    title: "Fantasy",
    artist: "Jay Chou",
    edition: null,
    year: 2021,
    media_type: "cd",
    parent_boxset_id: null,
    shelf_id: "shelf-weekend",
    sort_order: 3,
    custom_extras_json: null,
    cover_path: svgArt("#9c1f35", "#3b0a14", "#ef5350", "Fantasy", "Jay Chou", "arch"),
    rating: 4,
    track_count: 7,
    total_duration_ms: 1_860_000,
    stickers: [],
  },
  {
    id: "rel-comeaway",
    title: "Come Away With Me",
    artist: "Norah Jones",
    edition: null,
    year: 2021,
    media_type: "cd",
    parent_boxset_id: null,
    shelf_id: "shelf-night",
    sort_order: 4,
    custom_extras_json: null,
    cover_path: svgArt("#94bbd6", "#2f536e", "#dfeef7", "Come Away", "Norah Jones", "orb"),
    rating: 5,
    track_count: 8,
    total_duration_ms: 2_010_000,
    stickers: [],
  },
  {
    id: "rel-moonriver",
    title: "Moon River",
    artist: "Frank Ocean",
    edition: "Neon Nights",
    year: 2022,
    media_type: "cd",
    parent_boxset_id: null,
    shelf_id: "shelf-night",
    sort_order: 5,
    custom_extras_json: null,
    cover_path: svgArt("#7e1830", "#17050b", "#ff2378", "Moon River", "Frank Ocean", "split"),
    rating: 5,
    track_count: 9,
    total_duration_ms: 2_310_000,
    stickers: [
      {
        sticker_id: "stk-late",
        label: "LATE NIGHT",
        color_hex: "#eb6f92",
        style: "pill",
        pos_x: 0.24,
        pos_y: 0.14,
        rotation_deg: -3,
      },
      {
        sticker_id: "stk-hires",
        label: "24-BIT",
        color_hex: "#7aa2f7",
        style: "tape",
        pos_x: 0.78,
        pos_y: 0.14,
        rotation_deg: 3,
      },
    ],
  },
  {
    id: "rel-afterhours",
    title: "After Hours",
    artist: "The Weeknd",
    edition: null,
    year: 2022,
    media_type: "cd",
    parent_boxset_id: null,
    shelf_id: "shelf-night",
    sort_order: 6,
    custom_extras_json: null,
    cover_path: svgArt("#6f1120", "#1c0408", "#e53935", "After Hours", "The Weeknd", "ring"),
    rating: 5,
    track_count: 8,
    total_duration_ms: 2_190_000,
    stickers: [],
  },
  {
    id: "rel-midnights",
    title: "Midnights",
    artist: "Taylor Swift",
    edition: null,
    year: 2023,
    media_type: "cd",
    parent_boxset_id: null,
    shelf_id: "shelf-night",
    sort_order: 7,
    custom_extras_json: null,
    cover_path: svgArt("#5d3aa6", "#1d113d", "#9f7aea", "Midnights", "Taylor Swift", "diamond"),
    rating: 4,
    track_count: 8,
    total_duration_ms: 2_080_000,
    stickers: [],
  },
  {
    id: "rel-sos",
    title: "SOS",
    artist: "SZA",
    edition: null,
    year: 2024,
    media_type: "cd",
    parent_boxset_id: null,
    shelf_id: "shelf-heavy",
    sort_order: 8,
    custom_extras_json: null,
    cover_path: svgArt("#95b7d4", "#1b4466", "#d8ecff", "SOS", "SZA", "horizon"),
    rating: 5,
    track_count: 8,
    total_duration_ms: 2_250_000,
    stickers: [],
  },
  {
    id: "rel-sweet",
    title: "Short n' Sweet",
    artist: "Sabrina Carpenter",
    edition: null,
    year: 2024,
    media_type: "cd",
    parent_boxset_id: null,
    shelf_id: "shelf-weekend",
    sort_order: 9,
    custom_extras_json: null,
    cover_path: svgArt("#e27098", "#5f1f3a", "#ffbad2", "Short n' Sweet", "Sabrina", "orb"),
    rating: 4,
    track_count: 8,
    total_duration_ms: 1_960_000,
    stickers: [],
  },
  {
    id: "rel-ds-2005",
    title: "Ти живий",
    artist: "Димна Суміш",
    edition: null,
    year: 2005,
    media_type: "cd",
    parent_boxset_id: null,
    shelf_id: "shelf-heavy",
    sort_order: 10,
    custom_extras_json: null,
    cover_path: svgArt("#2a9d8f", "#102e2b", "#8be0d5", "Ти живий", "Димна Суміш", "stripe"),
    rating: 5,
    track_count: 9,
    total_duration_ms: 1_940_000,
    stickers: [],
  },
  {
    id: "rel-ds-2008",
    title: "В Країні Ілюзій",
    artist: "Димна Суміш",
    edition: null,
    year: 2008,
    media_type: "cd",
    parent_boxset_id: null,
    shelf_id: "shelf-heavy",
    sort_order: 11,
    custom_extras_json: null,
    cover_path: svgArt("#c94318", "#3f1407", "#f28e5c", "В Країні Ілюзій", "Димна Суміш", "diamond"),
    rating: 5,
    track_count: 13,
    total_duration_ms: 2_610_000,
    stickers: [],
  },
  {
    id: "rel-ds-2009",
    title: "Димна Суміш",
    artist: "Димна Суміш",
    edition: null,
    year: 2009,
    media_type: "cd",
    parent_boxset_id: null,
    shelf_id: "shelf-heavy",
    sort_order: 12,
    custom_extras_json: null,
    cover_path: svgArt("#5b488e", "#1d1633", "#a992f0", "Димна Суміш", "Димна Суміш", "arch"),
    rating: 5,
    track_count: 14,
    total_duration_ms: 2_820_000,
    stickers: [
      {
        sticker_id: "stk-fav",
        label: "FAVORITE",
        color_hex: "#e05a2b",
        style: "pill",
        pos_x: 0.76,
        pos_y: 0.16,
        rotation_deg: -5,
      },
    ],
  },
  {
    id: "rel-america",
    title: "History",
    artist: "America",
    edition: "Greatest Hits",
    year: 1975,
    media_type: "cd",
    parent_boxset_id: null,
    shelf_id: "shelf-weekend",
    sort_order: 13,
    custom_extras_json: null,
    cover_path: svgArt("#d9a45b", "#4e3312", "#f6d799", "History", "America", "ring"),
    rating: 5,
    track_count: 12,
    total_duration_ms: 2_380_000,
    stickers: [],
  },
];

const makeTracks = (releaseId: string, titles: string[], fmt: string, bitrate: number): Track[] =>
  titles.map((title, i) => ({
    id: `${releaseId}-t${i + 1}`,
    release_id: releaseId,
    file_path: `/Music/${releaseId}/${i + 1}. ${title}.${fmt}`,
    disc_number: 1,
    track_number: i + 1,
    title,
    artist: releases.find((r) => r.id === releaseId)?.artist ?? "",
    duration_ms: 188_000 + (i % 5) * 14_000,
    format: fmt,
    bitrate_kbps: bitrate,
    replaygain_track: null,
    replaygain_album: null,
    rating: i === 0 ? 5 : 0,
  }));

const tracksByRelease: Record<string, Track[]> = {
  "rel-ctrl": makeTracks("rel-ctrl", ["Supermodel", "Love Galore", "Doves in the Wind", "Drew Barrymore", "Prom", "The Weekend", "Garden", "Broken Clocks"], "flac", 940),
  "rel-folklore": makeTracks("rel-folklore", ["the 1", "cardigan", "the last great american dynasty", "exile", "my tears ricochet", "mirrorball", "seven", "august"], "flac", 920),
  "rel-rainbows": makeTracks("rel-rainbows", ["15 Step", "Bodysnatchers", "Nude", "Weird Fishes", "All I Need", "Faust Arp", "Reckoner", "Jigsaw Falling Into Place"], "flac", 980),
  "rel-fantasy": makeTracks("rel-fantasy", ["Love Before AD", "Simple Love", "Ninja", "Silence", "Shanghai 1943", "I Find It Hard to Say", "William's Castle"], "flac", 900),
  "rel-comeaway": makeTracks("rel-comeaway", ["Don't Know Why", "Seven Years", "Cold Cold Heart", "Feelin' the Same Way", "Come Away With Me", "Shoot the Moon", "Turn Me On", "Lonestar"], "flac", 910),
  "rel-moonriver": makeTracks("rel-moonriver", ["Moon River", "Wider Skies", "Neon Harbor", "Glass Bridge", "Paper Boats", "Morning Light", "Other Side", "Quiet Current", "Afterglow"], "flac", 1020),
  "rel-afterhours": makeTracks("rel-afterhours", ["Alone Again", "Too Late", "Hardest to Love", "Scared to Live", "Snowchild", "Blinding Lights", "In Your Eyes", "Save Your Tears"], "flac", 990),
  "rel-midnights": makeTracks("rel-midnights", ["Lavender Haze", "Maroon", "Anti-Hero", "Snow on the Beach", "Midnight Rain", "Bejeweled", "Labyrinth", "Karma"], "flac", 950),
  "rel-sos": makeTracks("rel-sos", ["SOS", "Kill Bill", "Seek & Destroy", "Low", "Blind", "Snooze", "Notice Me", "Open Arms"], "flac", 970),
  "rel-sweet": makeTracks("rel-sweet", ["Taste", "Please Please Please", "Good Graces", "Sharpest Tool", "Coincidence", "Espresso", "Juno", "Bed Chem"], "flac", 930),
  "rel-ds-2005": makeTracks("rel-ds-2005", ["Разом", "Певно", "Ти живий", "Протидія", "Герой", "Говінда", "Стіна", "Жити знову", "Молоток"], "flac", 940),
  "rel-ds-2008": makeTracks("rel-ds-2008", ["В Країні Ілюзій", "Листи", "Ні", "Школа", "Психоделічні краї", "Земля-Небо", "Р'Н'Р", "Океан", "Вкрай Стомлений", "Інший Світ", "Сльози", "Хіппі", "Молоток (remix)"], "flac", 980),
  "rel-ds-2009": makeTracks("rel-ds-2009", ["Кращий Друг Самурая", "Кожної Весни", "Повмирай Зі Мною", "Танцюй Танцюй", "Все В Його Вухах", "Згадуй Бійся Плач І Зви", "Бийся За Життя", "Шукай", "Карма", "Друг Повернись", "Я Один", "На Ножах", "Геть", "R'N'R (bonus RMX)"], "flac", 960),
  "rel-america": makeTracks("rel-america", ["A Horse with No Name", "I Need You", "Sandman", "Ventura Highway", "Don't Cross the River", "Only in Your Heart", "Muskrat Love", "Tin Man", "Lonely People", "Sister Golden Hair", "Daisy Jane", "Woman Tonight"], "opus", 160),
};

const DEMO_LYRICS: LyricsResult = {
  source: "local-lrc",
  synced: true,
  raw_text: "",
  lines: [
    { time_ms: 0, text: "Wider skies are waiting for us" },
    { time_ms: 6_000, text: "Paper boats along the river" },
    { time_ms: 12_000, text: "Somewhere past the morning light" },
    { time_ms: 19_000, text: "We will find the other side" },
    { time_ms: 26_000, text: "Drifting where the water goes" },
    { time_ms: 34_000, text: "Neon reflections fade to quiet gold" },
    { time_ms: 42_000, text: "Hold the rhythm till the room turns slow" },
    { time_ms: 51_000, text: "Every echo carries us back home" },
    { time_ms: 60_000, text: "Moonlight settles on the open street" },
    { time_ms: 70_000, text: "No hurry left between the beats" },
  ],
};

let activeQueue: Track[] = [...(tracksByRelease["rel-moonriver"] ?? [])];
let originalQueue: Track[] = [...activeQueue];

let playback: PlaybackState = {
  status: "paused",
  current_track: activeQueue[0] ?? null,
  next_track: activeQueue[1] ?? null,
  position_ms: 14_000,
  duration_ms: activeQueue[0]?.duration_ms ?? 188_000,
  volume: 0.85,
  speed: 1.0,
  gapless: true,
  queue_index: 0,
  queue_len: activeQueue.length,
  audio_backend: "browser-preview",
  error: null,
  shuffle: false,
  repeat_mode: "off",
  queue: [...activeQueue],
};

let lastTick = Date.now();

function advanceClock() {
  const now = Date.now();
  if (playback.status === "playing") {
    const nextPos = playback.position_ms + Math.round((now - lastTick) * playback.speed);
    if (playback.duration_ms > 0 && nextPos >= playback.duration_ms) {
      if (playback.repeat_mode === "one") {
        playback = { ...playback, position_ms: 0 };
      } else if (playback.queue_index + 1 < activeQueue.length) {
        const idx = playback.queue_index + 1;
        const tr = activeQueue[idx];
        playback = {
          ...playback,
          current_track: tr,
          next_track: activeQueue[idx + 1] ?? null,
          position_ms: 0,
          duration_ms: tr.duration_ms ?? 188_000,
          queue_index: idx,
        };
      } else if (playback.repeat_mode === "all" && activeQueue.length > 0) {
        const tr = activeQueue[0];
        playback = {
          ...playback,
          current_track: tr,
          next_track: activeQueue[1] ?? null,
          position_ms: 0,
          duration_ms: tr.duration_ms ?? 188_000,
          queue_index: 0,
        };
      } else {
        playback = { ...playback, status: "stopped", position_ms: 0 };
      }
    } else {
      playback = { ...playback, position_ms: Math.min(playback.duration_ms, nextPos) };
    }
  }
  lastTick = now;
}

function allTracksList(): Track[] {
  return releases.flatMap((r) => tracksByRelease[r.id] ?? []);
}

function syncQueueSnapshot(): PlaybackState {
  return {
    ...playback,
    queue_len: activeQueue.length,
    queue: [...activeQueue],
  };
}

function shuffleArr<T>(arr: T[]): T[] {
  const copy = [...arr];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export async function mockInvoke<T>(cmd: string, args: Record<string, unknown> = {}): Promise<T> {
  advanceClock();
  switch (cmd) {
    case "list_releases": {
      const search = String(args.search ?? "").trim().toLowerCase();
      return releases.filter((r) => !search || `${r.artist} ${r.title}`.toLowerCase().includes(search)) as T;
    }
    case "list_releases_filtered": {
      const search = String(args.search ?? "").trim().toLowerCase();
      const mediaType = args.mediaType ? String(args.mediaType) : null;
      const shelfId = args.shelfId ? String(args.shelfId) : null;
      const stickerId = args.stickerId ? String(args.stickerId) : null;
      return releases.filter((r) => {
        if (search && !`${r.artist} ${r.title}`.toLowerCase().includes(search)) return false;
        if (mediaType && mediaType !== "all" && r.media_type !== mediaType) return false;
        if (shelfId && r.shelf_id !== shelfId) return false;
        if (stickerId && !r.stickers.some((s) => s.sticker_id === stickerId)) return false;
        return true;
      }) as T;
    }
    case "list_all_tracks": {
      const search = String(args.search ?? "").trim().toLowerCase();
      const all = allTracksList();
      if (!search) return all as T;
      return all.filter((t) => {
        const rel = releases.find((r) => r.id === t.release_id);
        return `${t.title} ${t.artist ?? ""} ${rel?.title ?? ""}`.toLowerCase().includes(search);
      }) as T;
    }
    case "get_release_detail": {
      const rel = releases.find((r) => r.id === args.releaseId);
      if (!rel) return null as T;
      const detail: ReleaseDetail = {
        release: rel,
        tracks: tracksByRelease[rel.id] ?? [],
        stickers: rel.stickers,
        child_releases: [],
      };
      return detail as T;
    }
    case "set_track_rating": {
      const trackId = String(args.trackId);
      const rating = Number(args.rating ?? 0);
      for (const key of Object.keys(tracksByRelease)) {
        tracksByRelease[key] = tracksByRelease[key].map((t) =>
          t.id === trackId ? { ...t, rating } : t
        );
      }
      activeQueue = activeQueue.map((t) => (t.id === trackId ? { ...t, rating } : t));
      originalQueue = originalQueue.map((t) => (t.id === trackId ? { ...t, rating } : t));
      if (playback.current_track?.id === trackId) {
        playback = { ...playback, current_track: { ...playback.current_track, rating } };
      }
      return undefined as T;
    }
    case "set_release_rating": {
      const rid = String(args.releaseId);
      const rating = Number(args.rating ?? 0);
      releases = releases.map((r) => (r.id === rid ? { ...r, rating } : r));
      return undefined as T;
    }
    case "list_shelves":
      return [...shelves] as T;
    case "create_shelf": {
      const name = String(args.name ?? "Playlist").trim() || "Playlist";
      const shelf: Shelf = { id: `shelf-${Date.now()}`, name, sort_order: shelves.length };
      shelves = [...shelves, shelf];
      return shelf as T;
    }
    case "delete_shelf": {
      const id = String(args.shelfId);
      shelves = shelves.filter((s) => s.id !== id);
      releases = releases.map((r) => (r.shelf_id === id ? { ...r, shelf_id: null } : r));
      return undefined as T;
    }
    case "list_stickers":
      return [...stickers] as T;
    case "create_sticker": {
      const stk: Sticker = {
        id: `stk-${Date.now()}`,
        label: String(args.label ?? "TAG").trim().toUpperCase() || "TAG",
        color_hex: String(args.colorHex ?? "#e05a2b"),
        style: args.style ? String(args.style) : "pill",
      };
      stickers = [...stickers, stk];
      return stk as T;
    }
    case "delete_sticker": {
      const id = String(args.stickerId);
      stickers = stickers.filter((s) => s.id !== id);
      releases = releases.map((r) => ({
        ...r,
        stickers: r.stickers.filter((s) => s.sticker_id !== id),
      }));
      return undefined as T;
    }
    case "attach_release_sticker": {
      const stk = stickers.find((s) => s.id === args.stickerId);
      if (stk) {
        releases = releases.map((r) => {
          if (r.id !== args.releaseId) return r;
          const rest = r.stickers.filter((s) => s.sticker_id !== stk.id);
          return {
            ...r,
            stickers: [
              ...rest,
              {
                sticker_id: stk.id,
                label: stk.label,
                color_hex: stk.color_hex,
                style: stk.style,
                pos_x: Number(args.posX ?? 0.75),
                pos_y: Number(args.posY ?? 0.16),
                rotation_deg: Number(args.rotationDeg ?? -4),
              },
            ],
          };
        });
      }
      return undefined as T;
    }
    case "remove_release_sticker":
      releases = releases.map((r) =>
        r.id === args.releaseId
          ? { ...r, stickers: r.stickers.filter((s) => s.sticker_id !== args.stickerId) }
          : r
      );
      return undefined as T;
    case "get_app_setting": {
      const key = String(args.key ?? "");
      if (mockSettingsMap.has(key)) return mockSettingsMap.get(key)! as T;
      try {
        return (localStorage.getItem(SETTINGS_LS_PREFIX + key) ?? null) as T;
      } catch {
        return null as T;
      }
    }
    case "set_app_setting": {
      const key = String(args.key ?? "");
      const value = String(args.value ?? "");
      mockSettingsMap.set(key, value);
      try {
        localStorage.setItem(SETTINGS_LS_PREFIX + key, value);
      } catch {
        // ignore storage quota errors in preview
      }
      return undefined as T;
    }
    case "list_library_folders":
      return [...mockLibraryFolders] as T;
    case "add_library_folder":
    case "scan_folder": {
      const p = String(args.path ?? "").trim();
      if (p && !mockLibraryFolders.includes(p)) {
        mockLibraryFolders = [...mockLibraryFolders, p];
      }
      return {
        root_path: p,
        files_found: 12,
        tracks_indexed: 12,
        releases_indexed: 1,
        errors: 0,
        elapsed_ms: 140,
      } as T;
    }
    case "remove_library_folder": {
      const p = String(args.path ?? "");
      mockLibraryFolders = mockLibraryFolders.filter((f) => f !== p);
      return [...mockLibraryFolders] as T;
    }
    case "list_ignored_folders":
      return [...mockIgnoredFolders] as T;
    case "add_ignored_folder": {
      const p = String(args.path ?? "").trim();
      if (p && !mockIgnoredFolders.includes(p)) {
        mockIgnoredFolders = [...mockIgnoredFolders, p];
      }
      return [...mockIgnoredFolders] as T;
    }
    case "remove_ignored_folder": {
      const p = String(args.path ?? "");
      mockIgnoredFolders = mockIgnoredFolders.filter((f) => f !== p);
      return [...mockIgnoredFolders] as T;
    }
    case "list_directory_subdirs":
      return [
        "/storage/emulated/0/Music",
        "/storage/emulated/0/Download",
        "/storage/emulated/0/Audio",
      ] as T;
    case "get_dsp_config":
      return { ...mockDspConfig, eq_bands: mockDspConfig.eq_bands.map((b) => ({ ...b })) } as T;
    case "set_dsp_config": {
      if (args.config && typeof args.config === "object") {
        mockDspConfig = args.config as typeof mockDspConfig;
      }
      return { ...mockDspConfig, eq_bands: mockDspConfig.eq_bands.map((b) => ({ ...b })) } as T;
    }
    case "rescan_folder":
      return {
        root_path: String(args.path ?? ""),
        files_found: 48,
        tracks_indexed: 48,
        releases_indexed: 4,
        errors: 0,
        elapsed_ms: 185,
      } as T;
    case "rescan_all_folders":
      return {
        root_path: `${mockLibraryFolders.length} folders`,
        files_found: 128,
        tracks_indexed: 128,
        releases_indexed: releases.length,
        errors: 0,
        elapsed_ms: 260,
      } as T;
    case "convert_tracks_to_opus": {
      const ids = (args.trackIds as string[]) ?? [];
      const br = Number(args.bitrateKbps ?? 160);
      const outDir = String(args.outputDir ?? "/Music/Opus");
      return {
        converted: ids.length,
        failed: 0,
        output_files: ids.map((id) => `${outDir}/${id}_${br}k.opus`),
        errors: [],
      } as T;
    }
    case "replace_tracks_with_opus": {
      const ids = new Set((args.trackIds as string[]) ?? []);
      const br = Number(args.bitrateKbps ?? 160);
      const outFiles: string[] = [];
      for (const key of Object.keys(tracksByRelease)) {
        tracksByRelease[key] = tracksByRelease[key].map((t) => {
          if (!ids.has(t.id)) return t;
          const nextPath = t.file_path.replace(/\.[^/.]+$/, "") + ".opus";
          outFiles.push(nextPath);
          return { ...t, file_path: nextPath, format: "opus", bitrate_kbps: br };
        });
      }
      return {
        converted: outFiles.length,
        failed: 0,
        output_files: outFiles,
        errors: [],
      } as T;
    }
    case "hide_to_tray":
      return undefined as T;
    case "get_playback_tick": {
      if (playback.status === "playing" && playback.duration_ms > 0) {
        playback.position_ms = (playback.position_ms + 400) % playback.duration_ms;
      }
      return {
        status: playback.status,
        current_track_id: playback.current_track?.id ?? null,
        position_ms: playback.position_ms,
        duration_ms: playback.duration_ms,
        queue_index: playback.queue_index,
        queue_len: activeQueue.length,
        queue_version: 1,
        volume: playback.volume,
        speed: playback.speed,
        shuffle: Boolean(playback.shuffle),
        repeat_mode: playback.repeat_mode ?? "off",
        error: playback.error,
      } as T;
    }
    case "ytmusic_check_auth":
    case "ytmusic_get_auth_status": {
      const stored = (window as unknown as { __ytmMockAuthed?: boolean }).__ytmMockAuthed ?? false;
      const auth = (args.auth as { auth_mode?: string; browser?: string }) ?? {};
      const isAuthed = stored || Boolean(auth.auth_mode && auth.auth_mode !== "none");
      return {
        authenticated: isAuthed,
        premium_audio: isAuthed,
        account_name: isAuthed ? "Vladyslav" : null,
        account_handle: isAuthed ? "@soundical_demo" : null,
        avatar_url: isAuthed
          ? svgArt("#ff6b3d", "#2c1109", "#ffd1b8", "V", "", "orb")
          : null,
        detail: isAuthed
          ? "Увійшли як Vladyslav · Premium активний (демо)"
          : "Анонімний режим (без входу в акаунт)",
      } as T;
    }
    case "ytmusic_open_login":
    case "ytmusic_open_login_window":
      return undefined as T;
    case "ytmusic_finish_login_window":
    case "ytmusic_save_cookie_auth": {
      (window as unknown as { __ytmMockAuthed?: boolean }).__ytmMockAuthed = true;
      return {
        authenticated: true,
        premium_audio: true,
        account_name: "Vladyslav",
        account_handle: "@soundical_demo",
        avatar_url: svgArt("#ff6b3d", "#2c1109", "#ffd1b8", "V", "", "orb"),
        detail: "Увійшли як Vladyslav · Premium активний (демо)",
      } as T;
    }
    case "ytmusic_logout":
      (window as unknown as { __ytmMockAuthed?: boolean }).__ytmMockAuthed = false;
      return undefined as T;
    case "ytmusic_home":
      return {
        title: "Головна",
        subtitle: "Добірки на основі вашого смаку",
        description: null,
        thumbnail_url: null,
        playlist_id: null,
        browse_type: "home",
        sections: [
          {
            title: "Швидкий вибір",
            subtitle: "Почніть радіо з треку",
            layout: "quick_picks",
            browse_id: null,
            items: [
              { id: "XFkzRNyygfk", video_id: "XFkzRNyygfk", browse_id: null, playlist_id: "RDAMVMXFkzRNyygfk", title: "Creep", subtitle: "Radiohead • Pablo Honey", artist: "Radiohead", album: "Pablo Honey", duration_ms: 238_000, thumbnail_url: svgArt("#c83e1d", "#200b06", "#ffb89c", "Creep", "Radiohead", "grid"), item_type: "song", is_explicit: true },
              { id: "u7K72X4eo_s", video_id: "u7K72X4eo_s", browse_id: null, playlist_id: null, title: "Teardrop", subtitle: "Massive Attack • Mezzanine", artist: "Massive Attack", album: "Mezzanine", duration_ms: 330_000, thumbnail_url: svgArt("#2e3440", "#11141a", "#88c0d0", "Teardrop", "Massive Attack", "ring"), item_type: "song", is_explicit: false },
              { id: "1w7OgIMMRc4", video_id: "1w7OgIMMRc4", browse_id: null, playlist_id: null, title: "Sweet Child O' Mine", subtitle: "Guns N' Roses • Appetite", artist: "Guns N' Roses", album: "Appetite", duration_ms: 356_000, thumbnail_url: svgArt("#7a1c2d", "#18060a", "#ff8ba0", "Sweet", "GNR", "orb"), item_type: "song", is_explicit: false },
              { id: "Zi_XLOBDo_Y", video_id: "Zi_XLOBDo_Y", browse_id: null, playlist_id: null, title: "Billie Jean", subtitle: "Michael Jackson • Thriller", artist: "Michael Jackson", album: "Thriller", duration_ms: 294_000, thumbnail_url: svgArt("#5d3aa6", "#140b26", "#cba6f7", "Billie", "MJ", "diamond"), item_type: "song", is_explicit: false },
              { id: "hTWKbfoikeg", video_id: "hTWKbfoikeg", browse_id: null, playlist_id: null, title: "Smells Like Teen Spirit", subtitle: "Nirvana • Nevermind", artist: "Nirvana", album: "Nevermind", duration_ms: 301_000, thumbnail_url: svgArt("#2f5a9e", "#0c182c", "#7aa2f7", "Nevermind", "Nirvana", "arch"), item_type: "song", is_explicit: false },
              { id: "fJ9rUzIMcZQ", video_id: "fJ9rUzIMcZQ", browse_id: null, playlist_id: null, title: "Bohemian Rhapsody", subtitle: "Queen • A Night at the Opera", artist: "Queen", album: "Opera", duration_ms: 354_000, thumbnail_url: svgArt("#3a4b38", "#101710", "#a8e2dd", "Queen", "Opera", "horizon"), item_type: "song", is_explicit: false },
              { id: "kXYiU_JCYtU", video_id: "kXYiU_JCYtU", browse_id: null, playlist_id: null, title: "Numb", subtitle: "Linkin Park • Meteora", artist: "Linkin Park", album: "Meteora", duration_ms: 185_000, thumbnail_url: svgArt("#4e5964", "#15191e", "#b9cde2", "Meteora", "Linkin Park", "grid"), item_type: "song", is_explicit: false },
              { id: "bpOSxM0rNPM", video_id: "bpOSxM0rNPM", browse_id: null, playlist_id: null, title: "Do I Wanna Know?", subtitle: "Arctic Monkeys • AM", artist: "Arctic Monkeys", album: "AM", duration_ms: 272_000, thumbnail_url: svgArt("#1e1e24", "#08080a", "#f4f4f6", "AM", "Arctic Monkeys", "ring"), item_type: "song", is_explicit: false },
            ],
          },
          {
            title: "Рекомендовані альбоми та мікси",
            subtitle: null,
            layout: "carousel",
            browse_id: null,
            items: [
              { id: "MPREb_R6C9lU4QEg2", video_id: null, browse_id: "MPREb_R6C9lU4QEg2", playlist_id: null, title: "In Rainbows", subtitle: "Album • Radiohead • 2007", artist: "Radiohead", album: "In Rainbows", duration_ms: null, thumbnail_url: svgArt("#c83e1d", "#1e0904", "#ffaa44", "In Rainbows", "Radiohead", "grid"), item_type: "album", is_explicit: false },
              { id: "PL_midnight_mix", video_id: null, browse_id: "VLPL_midnight_mix", playlist_id: "PL_midnight_mix", title: "Нічний мікс", subtitle: "Playlist • YouTube Music", artist: "YouTube Music", album: null, duration_ms: null, thumbnail_url: svgArt("#2e3440", "#0e1218", "#88c0d0", "Night Mix", "YT Music", "orb"), item_type: "playlist", is_explicit: false },
              { id: "MPREb_okcomputer", video_id: null, browse_id: "MPREb_okcomputer", playlist_id: null, title: "OK Computer", subtitle: "Album • Radiohead • 1997", artist: "Radiohead", album: "OK Computer", duration_ms: null, thumbnail_url: svgArt("#3b5578", "#101824", "#b9cde2", "OK Computer", "Radiohead", "diamond"), item_type: "album", is_explicit: false },
              { id: "UCr_iyUANcn9OX_yy9piYoLw", video_id: null, browse_id: "UCr_iyUANcn9OX_yy9piYoLw", playlist_id: null, title: "Radiohead", subtitle: "Artist • 21M subscribers", artist: "Radiohead", album: null, duration_ms: null, thumbnail_url: svgArt("#8c3046", "#200b10", "#ebbcba", "RH", "", "ring"), item_type: "artist", is_explicit: false },
            ],
          },
        ],
        tracks: [],
      } as T;
    case "ytmusic_explore":
      return {
        title: "Топи й огляд",
        subtitle: "Чарти, новинки, настрої та жанри",
        description: null,
        thumbnail_url: null,
        playlist_id: null,
        browse_type: "explore",
        sections: [
          {
            title: "Топ-пісні сьогодні",
            subtitle: "Щотижневий чарт",
            layout: "list",
            browse_id: null,
            items: [
              { id: "c1", video_id: "bpOSxM0rNPM", browse_id: null, playlist_id: null, title: "Do I Wanna Know?", subtitle: "Arctic Monkeys • AM", artist: "Arctic Monkeys", album: "AM", duration_ms: 272_000, thumbnail_url: svgArt("#1e1e24", "#08080a", "#f4f4f6", "AM", "Arctic Monkeys", "ring"), item_type: "song", is_explicit: false },
              { id: "c2", video_id: "XFkzRNyygfk", browse_id: null, playlist_id: null, title: "Creep", subtitle: "Radiohead • Pablo Honey", artist: "Radiohead", album: "Pablo Honey", duration_ms: 238_000, thumbnail_url: svgArt("#c83e1d", "#200b06", "#ffb89c", "Creep", "Radiohead", "grid"), item_type: "song", is_explicit: true },
              { id: "c3", video_id: "u7K72X4eo_s", browse_id: null, playlist_id: null, title: "Teardrop", subtitle: "Massive Attack • Mezzanine", artist: "Massive Attack", album: "Mezzanine", duration_ms: 330_000, thumbnail_url: svgArt("#2e3440", "#11141a", "#88c0d0", "Teardrop", "Massive Attack", "ring"), item_type: "song", is_explicit: false },
              { id: "c4", video_id: "kXYiU_JCYtU", browse_id: null, playlist_id: null, title: "Numb", subtitle: "Linkin Park • Meteora", artist: "Linkin Park", album: "Meteora", duration_ms: 185_000, thumbnail_url: svgArt("#4e5964", "#15191e", "#b9cde2", "Meteora", "Linkin Park", "grid"), item_type: "song", is_explicit: false },
            ],
          },
          {
            title: "Нові релізи та чарт-альбоми",
            subtitle: null,
            layout: "carousel",
            browse_id: null,
            items: [
              { id: "MPREb_R6C9lU4QEg2", video_id: null, browse_id: "MPREb_R6C9lU4QEg2", playlist_id: null, title: "In Rainbows", subtitle: "Album • Radiohead", artist: "Radiohead", album: null, duration_ms: null, thumbnail_url: svgArt("#c83e1d", "#1e0904", "#ffaa44", "In Rainbows", "Radiohead", "grid"), item_type: "album", is_explicit: false },
              { id: "VLPL_ukraine_top", video_id: null, browse_id: "VLPL_ukraine_top", playlist_id: "PL_ukraine_top", title: "Топ-100 Україна", subtitle: "Chart • YouTube Music", artist: "YouTube Music", album: null, duration_ms: null, thumbnail_url: svgArt("#2f5a9e", "#0e1d36", "#ffd54f", "UA Top 100", "Charts", "horizon"), item_type: "playlist", is_explicit: false },
            ],
          },
        ],
        tracks: [],
      } as T;
    case "ytmusic_library": {
      const section = String(args.section ?? "liked");
      const authed = Boolean((window as unknown as { __ytmMockAuthed?: boolean }).__ytmMockAuthed);
      if (!authed) {
        throw new Error("Потрібен вхід у YouTube Music.");
      }
      if (section === "playlists") {
        return {
          title: "Збережені плейлисти",
          subtitle: "Із вашого акаунту",
          description: null,
          thumbnail_url: null,
          playlist_id: null,
          browse_type: "library",
          sections: [
            {
              title: "Ваші плейлисти",
              subtitle: null,
              layout: "carousel",
              browse_id: null,
              items: [
                { id: "VLPL_fav_rock", video_id: null, browse_id: "VLPL_fav_rock", playlist_id: "PL_fav_rock", title: "Улюблений рок", subtitle: "Playlist • 42 треки", artist: "Vladyslav", album: null, duration_ms: null, thumbnail_url: svgArt("#7a1c2d", "#18060a", "#ff8ba0", "Rock", "42", "arch"), item_type: "playlist", is_explicit: false },
                { id: "VLPL_coding", video_id: null, browse_id: "VLPL_coding", playlist_id: "PL_coding", title: "Late Night Coding", subtitle: "Playlist • 28 треків", artist: "Vladyslav", album: null, duration_ms: null, thumbnail_url: svgArt("#5d3aa6", "#140b26", "#cba6f7", "Coding", "28", "diamond"), item_type: "playlist", is_explicit: false },
              ],
            },
          ],
          tracks: [],
        } as T;
      }
      const libTracks = [
        { id: "XFkzRNyygfk", video_id: "XFkzRNyygfk", browse_id: null, playlist_id: "LM", title: "Creep", subtitle: "Radiohead • Pablo Honey", artist: "Radiohead", album: "Pablo Honey", duration_ms: 238_000, thumbnail_url: svgArt("#c83e1d", "#200b06", "#ffb89c", "Creep", "Radiohead", "grid"), item_type: "song", is_explicit: true },
        { id: "u7K72X4eo_s", video_id: "u7K72X4eo_s", browse_id: null, playlist_id: "LM", title: "Teardrop", subtitle: "Massive Attack • Mezzanine", artist: "Massive Attack", album: "Mezzanine", duration_ms: 330_000, thumbnail_url: svgArt("#2e3440", "#11141a", "#88c0d0", "Teardrop", "Massive Attack", "ring"), item_type: "song", is_explicit: false },
      ];
      return {
        title: section === "history" ? "Історія прослуховувань" : "Вподобані треки",
        subtitle: "Із вашого акаунту",
        description: null,
        thumbnail_url: null,
        playlist_id: "LM",
        browse_type: "library",
        sections: [{ title: "Треки", subtitle: null, layout: "list", browse_id: null, items: libTracks }],
        tracks: libTracks,
      } as T;
    }
    case "ytmusic_browse": {
      const bid = String(args.browseId ?? "MPREb_R6C9lU4QEg2");
      const tracks = [
        { id: "b1", video_id: "XFkzRNyygfk", browse_id: null, playlist_id: bid, title: "15 Step", subtitle: "Radiohead • 3:57", artist: "Radiohead", album: "In Rainbows", duration_ms: 237_000, thumbnail_url: svgArt("#c83e1d", "#1e0904", "#ffaa44", "In Rainbows", "Radiohead", "grid"), item_type: "song", is_explicit: false },
        { id: "b2", video_id: "u7K72X4eo_s", browse_id: null, playlist_id: bid, title: "Bodysnatchers", subtitle: "Radiohead • 4:02", artist: "Radiohead", album: "In Rainbows", duration_ms: 242_000, thumbnail_url: svgArt("#c83e1d", "#1e0904", "#ffaa44", "In Rainbows", "Radiohead", "grid"), item_type: "song", is_explicit: false },
        { id: "b3", video_id: "bpOSxM0rNPM", browse_id: null, playlist_id: bid, title: "Nude", subtitle: "Radiohead • 4:15", artist: "Radiohead", album: "In Rainbows", duration_ms: 255_000, thumbnail_url: svgArt("#c83e1d", "#1e0904", "#ffaa44", "In Rainbows", "Radiohead", "grid"), item_type: "song", is_explicit: false },
      ];
      return {
        title: bid.startsWith("VL") ? "Добірка плейлиста" : "In Rainbows",
        subtitle: bid.startsWith("VL") ? "Playlist • YouTube Music" : "Album • Radiohead • 2007",
        description: "Студійний альбом / плейлист із прямим стрімінгом у Soundical.",
        thumbnail_url: svgArt("#c83e1d", "#1e0904", "#ffaa44", bid.startsWith("VL") ? "Playlist" : "In Rainbows", "Radiohead", "grid"),
        playlist_id: bid,
        browse_type: bid.startsWith("UC") ? "artist" : bid.startsWith("VL") ? "playlist" : "album",
        sections: [{ title: "Трекліст", subtitle: null, layout: "list", browse_id: null, items: tracks }],
        tracks,
      } as T;
    }
    case "ytmusic_suggestions": {
      const q = String(args.query ?? "").trim();
      if (!q) return [] as T;
      return [`${q} live`, `${q} acoustic`, `${q} greatest hits`, `${q} album`] as T;
    }
    case "ytmusic_search_rich": {
      const q = String(args.query ?? "").trim() || "Radiohead";
      const filter = String(args.filter ?? "all");
      const songItems = [
        { id: "s1", video_id: "XFkzRNyygfk", browse_id: null, playlist_id: null, title: `${q} — Live Session`, subtitle: `Song • ${q}`, artist: q, album: "Live", duration_ms: 238_000, thumbnail_url: svgArt("#c83e1d", "#200b06", "#ffb89c", q, "Live", "grid"), item_type: "song", is_explicit: false },
        { id: "s2", video_id: "u7K72X4eo_s", browse_id: null, playlist_id: null, title: `Midnight ${q} (Acoustic)`, subtitle: "Song • Nordic Tapes", artist: "Nordic Tapes", album: "Sessions", duration_ms: 198_000, thumbnail_url: svgArt("#2e3440", "#161920", "#88c0d0", q, "Acoustic", "orb"), item_type: "song", is_explicit: false },
      ];
      const albumItems = [
        { id: "MPREb_R6C9lU4QEg2", video_id: null, browse_id: "MPREb_R6C9lU4QEg2", playlist_id: null, title: `${q} — Selected Works`, subtitle: `Album • ${q}`, artist: q, album: null, duration_ms: null, thumbnail_url: svgArt("#5d3aa6", "#140b26", "#cba6f7", q, "Album", "diamond"), item_type: "album", is_explicit: false },
      ];
      const sections = [];
      if (filter === "all") {
        sections.push({
          title: "Найкращий результат",
          subtitle: null,
          layout: "top_card",
          browse_id: null,
          items: [
            { id: "UCr_iyUANcn9OX_yy9piYoLw", video_id: null, browse_id: "UCr_iyUANcn9OX_yy9piYoLw", playlist_id: null, title: q, subtitle: "Artist • YouTube Music", artist: q, album: null, duration_ms: null, thumbnail_url: svgArt("#7a1c2d", "#18060a", "#ff8ba0", q, "Artist", "ring"), item_type: "artist", is_explicit: false },
            ...songItems,
          ],
        });
      }
      if (filter === "all" || filter === "songs" || filter === "videos") {
        sections.push({ title: "Пісні", subtitle: null, layout: "list", browse_id: null, items: songItems });
      }
      if (filter === "all" || filter === "albums" || filter === "playlists" || filter === "artists") {
        sections.push({ title: "Альбоми та добірки", subtitle: null, layout: "carousel", browse_id: null, items: albumItems });
      }
      return {
        title: `Пошук: ${q}`,
        subtitle: null,
        description: null,
        thumbnail_url: null,
        playlist_id: null,
        browse_type: "search",
        sections,
        tracks: songItems,
      } as T;
    }
    case "ytmusic_radio": {
      const vid = String(args.videoId ?? "XFkzRNyygfk");
      return [
        { id: vid, video_id: vid, browse_id: null, playlist_id: `RDAMVM${vid}`, title: "Creep", subtitle: "Radiohead", artist: "Radiohead", album: null, duration_ms: 238_000, thumbnail_url: null, item_type: "song", is_explicit: false },
        { id: "u7K72X4eo_s", video_id: "u7K72X4eo_s", browse_id: null, playlist_id: `RDAMVM${vid}`, title: "Teardrop", subtitle: "Massive Attack", artist: "Massive Attack", album: null, duration_ms: 330_000, thumbnail_url: null, item_type: "song", is_explicit: false },
      ] as T;
    }
    case "ytmusic_set_like":
      return undefined as T;
    case "ytmusic_download_track": {
      const vid = String(args.videoId ?? "demo");
      const br = Number(args.bitrateKbps ?? 160);
      const outDir = String(args.outputDir ?? "/Music/Downloads");
      return `${outDir}/${vid}_${br}k.opus` as T;
    }
    case "play_ytmusic_queue": {
      const items = (args.items as { video_id: string; title: string; artist: string; duration_ms?: number }[]) ?? [];
      const idx = Number(args.startIndex ?? 0);
      const autoRadio = args.autoRadio !== false;
      const qTracks: Track[] = items.map((it, i) => ({
        id: `ytm-${it.video_id}`,
        release_id: `ytm-rel-${it.video_id}`,
        file_path: "https://example.com/preview-stream",
        disc_number: 1,
        track_number: i + 1,
        title: it.title,
        artist: it.artist,
        duration_ms: it.duration_ms ?? 214_000,
        format: "ytmusic",
        bitrate_kbps: 256,
        replaygain_track: null,
        replaygain_album: null,
        rating: 0,
      }));
      if (items.length === 1 && autoRadio) {
        qTracks.push({
          id: "ytm-radio-1",
          release_id: "ytm-rel-radio-1",
          file_path: "ytm://u7K72X4eo_s",
          disc_number: 1,
          track_number: 2,
          title: "Teardrop (Radio)",
          artist: "Massive Attack",
          duration_ms: 330_000,
          format: "ytmusic",
          bitrate_kbps: 160,
          replaygain_track: null,
          replaygain_album: null,
          rating: 0,
        });
      }
      activeQueue = qTracks;
      originalQueue = qTracks;
      const cur = qTracks[idx] ?? qTracks[0] ?? null;
      playback = {
        ...playback,
        status: cur ? "playing" : "stopped",
        current_track: cur,
        next_track: qTracks[idx + 1] ?? null,
        position_ms: 0,
        duration_ms: cur?.duration_ms ?? 214_000,
        queue_index: idx,
      };
      return syncQueueSnapshot() as T;
    }
    case "scrape_metadata":
      return [
        {
          source: String(args.source ?? "ytmusic"),
          external_id: "dQw4w9WgXcQ",
          title: String(args.title ?? "Album"),
          artist: String(args.artist ?? "Artist"),
          year: 2024,
          country: "UA",
          format: "YT Music",
          edition: "Remaster",
          catalog_number: null,
          cover_url: svgArt("#9c1f35", "#1c0810", "#ff6b3d", String(args.title ?? "Album"), String(args.artist ?? "Artist"), "ring"),
        },
      ] as T;
    case "ytmusic_search": {
      const q = String(args.query ?? "").trim() || "ambient";
      const filter = String(args.filter ?? "songs");
      return [
        {
          video_id: "dQw4w9WgXcQ",
          title: `${q} — Live Session`,
          artist: "Soundical Radio",
          album: "YT Music Preview",
          duration_ms: 214_000,
          thumbnail_url: svgArt("#9c1f35", "#1c0810", "#ff6b3d", q, "YT Music", "ring"),
          item_type: filter === "albums" ? "album" : filter === "playlists" ? "playlist" : "stream",
        },
        {
          video_id: "M7lc1UVf-VE",
          title: `Midnight ${q} (Acoustic)`,
          artist: "Nordic Tapes",
          album: "YT Music Preview",
          duration_ms: 198_000,
          thumbnail_url: svgArt("#2e3440", "#161920", "#88c0d0", q, "Acoustic", "orb"),
          item_type: filter === "albums" ? "album" : filter === "playlists" ? "playlist" : "stream",
        },
        {
          video_id: "kJQP7kiw5Fk",
          title: `${q} — Studio Remaster`,
          artist: "Violet Echo",
          album: "YT Music Preview",
          duration_ms: 246_000,
          thumbnail_url: svgArt("#5d3aa6", "#1a1130", "#cba6f7", q, "Remaster", "diamond"),
          item_type: filter === "albums" ? "album" : filter === "playlists" ? "playlist" : "stream",
        },
      ] as T;
    }
    case "ytmusic_resolve_stream":
      return {
        video_id: String(args.videoId ?? "dQw4w9WgXcQ"),
        title: "YT Music Preview",
        artist: "Soundical Radio",
        duration_ms: 214_000,
        thumbnail_url: null,
        stream_url: "https://example.com/preview-stream",
      } as T;
    case "play_ytmusic_track": {
      const tr: Track = {
        id: `ytm-${String(args.videoId ?? "demo")}`,
        release_id: `ytm-rel-${String(args.videoId ?? "demo")}`,
        file_path: "https://example.com/preview-stream",
        disc_number: 1,
        track_number: 1,
        title: String(args.title ?? "YT Music Stream"),
        artist: String(args.artist ?? "YouTube Music"),
        duration_ms: Number(args.durationMs ?? 214_000),
        format: "ytmusic",
        bitrate_kbps: 160,
        replaygain_track: null,
        replaygain_album: null,
        rating: 0,
      };
      activeQueue = [tr];
      originalQueue = [tr];
      playback = {
        ...playback,
        status: "playing",
        current_track: tr,
        next_track: null,
        position_ms: 0,
        duration_ms: tr.duration_ms ?? 214_000,
        queue_index: 0,
      };
      return syncQueueSnapshot() as T;
    }
    case "update_release_media_type":
      releases = releases.map((r) =>
        r.id === args.releaseId ? { ...r, media_type: String(args.mediaType) } : r
      );
      return undefined as T;
    case "update_release_shelf":
      releases = releases.map((r) =>
        r.id === args.releaseId ? { ...r, shelf_id: (args.shelfId as string) ?? null } : r
      );
      return undefined as T;
    case "update_release_extras":
      releases = releases.map((r) =>
        r.id === args.releaseId
          ? { ...r, custom_extras_json: (args.customExtrasJson as string) ?? null }
          : r
      );
      return undefined as T;
    case "update_release_metadata": {
      const rid = String(args.releaseId ?? "");
      releases = releases.map((r) =>
        r.id === rid
          ? {
              ...r,
              title: args.title ? String(args.title) : r.title,
              artist: args.artist ? String(args.artist) : r.artist,
              year: typeof args.year === "number" ? args.year : r.year,
              edition: args.edition ? String(args.edition) : null,
            }
          : r
      );
      return {
        updated_db: 1,
        written_files: args.writeToFiles ? (tracksByRelease[rid]?.length ?? 0) : 0,
        file_errors: [],
        write_to_files: Boolean(args.writeToFiles),
      } as T;
    }
    case "update_release_edition":
      releases = releases.map((r) =>
        r.id === args.releaseId ? { ...r, edition: (args.edition as string) ?? null } : r
      );
      return undefined as T;
    case "play_release": {
      const tracks = tracksByRelease[String(args.releaseId)] ?? [];
      const idx = Math.max(0, Math.min(tracks.length - 1, Number(args.startTrackIndex ?? 0)));
      originalQueue = [...tracks];
      if (playback.shuffle && tracks.length > 1) {
        const cur = tracks[idx];
        activeQueue = [cur, ...shuffleArr(tracks.filter((_, i) => i !== idx))];
      } else {
        activeQueue = [...tracks];
      }
      const startIdx = playback.shuffle ? 0 : idx;
      const track = activeQueue[startIdx] ?? null;
      playback = {
        ...playback,
        status: track ? "playing" : "stopped",
        current_track: track,
        next_track: activeQueue[startIdx + 1] ?? null,
        position_ms: 0,
        duration_ms: track?.duration_ms ?? 0,
        queue_index: startIdx,
      };
      return syncQueueSnapshot() as T;
    }
    case "play_tracks": {
      const ids = (args.trackIds as string[]) ?? [];
      const byId = new Map(allTracksList().map((t) => [t.id, t]));
      const tracks = ids.map((id) => byId.get(id)).filter((t): t is Track => Boolean(t));
      const idx = Math.max(0, Math.min(Math.max(0, tracks.length - 1), Number(args.startIndex ?? 0)));
      originalQueue = [...tracks];
      if (playback.shuffle && tracks.length > 1) {
        const cur = tracks[idx];
        activeQueue = [cur, ...shuffleArr(tracks.filter((_, i) => i !== idx))];
      } else {
        activeQueue = [...tracks];
      }
      const startIdx = playback.shuffle ? 0 : idx;
      const track = activeQueue[startIdx] ?? null;
      playback = {
        ...playback,
        status: track ? "playing" : "stopped",
        current_track: track,
        next_track: activeQueue[startIdx + 1] ?? null,
        position_ms: 0,
        duration_ms: track?.duration_ms ?? 0,
        queue_index: startIdx,
      };
      return syncQueueSnapshot() as T;
    }
    case "pause_playback":
      playback = { ...playback, status: "paused" };
      return syncQueueSnapshot() as T;
    case "resume_playback":
      playback = { ...playback, status: playback.current_track ? "playing" : "stopped" };
      return syncQueueSnapshot() as T;
    case "stop_playback":
      activeQueue = [];
      originalQueue = [];
      playback = {
        ...playback,
        status: "stopped",
        current_track: null,
        next_track: null,
        position_ms: 0,
        duration_ms: 0,
        queue_index: 0,
        error: null,
      };
      return syncQueueSnapshot() as T;
    case "set_shuffle": {
      const enabled = Boolean(args.enabled);
      if (enabled !== Boolean(playback.shuffle)) {
        playback = { ...playback, shuffle: enabled };
        if (activeQueue.length > 1) {
          if (enabled) {
            if (originalQueue.length === 0) originalQueue = [...activeQueue];
            const cur = activeQueue[playback.queue_index] ?? activeQueue[0];
            activeQueue = [cur, ...shuffleArr(activeQueue.filter((t) => t.id !== cur.id))];
            playback = { ...playback, queue_index: 0, next_track: activeQueue[1] ?? null };
          } else if (originalQueue.length > 0) {
            const curId = playback.current_track?.id;
            activeQueue = [...originalQueue];
            const foundIdx = Math.max(0, activeQueue.findIndex((t) => t.id === curId));
            playback = {
              ...playback,
              queue_index: foundIdx,
              next_track: activeQueue[foundIdx + 1] ?? null,
            };
          }
        }
      }
      return syncQueueSnapshot() as T;
    }
    case "set_repeat_mode": {
      const raw = String(args.mode ?? "off");
      const mode: RepeatMode = raw === "all" ? "all" : raw === "one" ? "one" : "off";
      playback = { ...playback, repeat_mode: mode };
      return syncQueueSnapshot() as T;
    }
    case "save_release_image_data_url": {
      const releaseId = String(args.releaseId);
      const target = String(args.target);
      const dataUrl = String(args.dataUrl);
      if (target === "cover") {
        releases = releases.map((r) => (r.id === releaseId ? { ...r, cover_path: dataUrl } : r));
      } else {
        const key = target === "spine" ? "spine" : "back_cover";
        releases = releases.map((r) => {
          if (r.id !== releaseId) return r;
          let obj: Record<string, string> = {};
          if (r.custom_extras_json) {
            try {
              obj = JSON.parse(r.custom_extras_json) as Record<string, string>;
            } catch {
              obj = {};
            }
          }
          obj[key] = dataUrl;
          return { ...r, custom_extras_json: JSON.stringify(obj) };
        });
      }
      return dataUrl as T;
    }
    case "set_release_cover_file": {
      const releaseId = String(args.releaseId);
      const sourcePath = String(args.sourcePath);
      releases = releases.map((r) => (r.id === releaseId ? { ...r, cover_path: sourcePath } : r));
      return sourcePath as T;
    }
    case "read_image_data_url":
      return String(args.path) as T;
    case "apply_scraped_cover": {
      const releaseId = String(args.releaseId);
      const url = String(args.coverUrl);
      releases = releases.map((r) => (r.id === releaseId ? { ...r, cover_path: url } : r));
      return url as T;
    }
    case "next_track": {
      if (activeQueue.length === 0) return syncQueueSnapshot() as T;
      if (playback.repeat_mode === "one") {
        playback = { ...playback, status: "playing", position_ms: 0 };
        return syncQueueSnapshot() as T;
      }
      const nextIdx = playback.queue_index + 1;
      const track =
        nextIdx < activeQueue.length
          ? activeQueue[nextIdx]
          : playback.repeat_mode === "all"
            ? activeQueue[0]
            : null;
      const finalIdx = nextIdx < activeQueue.length ? nextIdx : 0;
      playback = track
        ? {
            ...playback,
            status: "playing",
            current_track: track,
            next_track: activeQueue[finalIdx + 1] ?? null,
            position_ms: 0,
            duration_ms: track.duration_ms ?? 0,
            queue_index: finalIdx,
          }
        : { ...playback, status: "stopped" };
      return syncQueueSnapshot() as T;
    }
    case "prev_track": {
      const prevIdx = Math.max(0, playback.queue_index - 1);
      const track = activeQueue[prevIdx] ?? playback.current_track;
      playback = {
        ...playback,
        status: track ? "playing" : "stopped",
        current_track: track,
        next_track: activeQueue[prevIdx + 1] ?? null,
        position_ms: 0,
        duration_ms: track?.duration_ms ?? 0,
        queue_index: prevIdx,
      };
      return syncQueueSnapshot() as T;
    }
    case "seek_track":
      playback = { ...playback, position_ms: Number(args.positionMs ?? 0) };
      return syncQueueSnapshot() as T;
    case "set_volume":
      playback = { ...playback, volume: Number(args.volume ?? 0.85) };
      return syncQueueSnapshot() as T;
    case "set_varispeed":
      playback = { ...playback, speed: Number(args.speed ?? 1.0) };
      return syncQueueSnapshot() as T;
    case "set_gapless":
      playback = { ...playback, gapless: Boolean(args.enabled) };
      return syncQueueSnapshot() as T;
    case "get_playback_state":
      return syncQueueSnapshot() as T;
    case "get_local_lyrics":
    case "fetch_online_lyrics":
      return DEMO_LYRICS as T;
    case "enqueue_ytmusic_track":
      return syncQueueSnapshot() as T;
    case "read_cover_cached":
      return String(args.path ?? "") as T;
    case "log_frontend_event":
      return undefined as T;
    case "get_recent_logs":
      return "[demo] browser preview mode — logs disabled" as T;
    case "get_log_file_path":
      return "(browser preview)" as T;
    case "set_logging_enabled":
    case "clear_logs":
      return undefined as T;
    case "get_cover_cache_stats":
      return { total_bytes: 2_900_000, thumb_bytes: 420_000, file_count: 18 } as T;
    case "clear_cover_thumb_cache":
    case "set_cover_cache_limit_mb":
      return 420_000 as T;
    case "ytmusic_list_channels":
      return [
        { name: "Primary Google", handle: "@primary", page_id: null, avatar_url: null, is_selected: true },
        { name: "Music Brand Channel", handle: "@musicbrand", page_id: "100000000001", avatar_url: null, is_selected: false },
      ] as T;
    case "ytmusic_select_channel":
      return {
        authenticated: true,
        premium_audio: true,
        account_name: args.pageId ? "Music Brand Channel" : "Primary Google",
        detail: "Канал перемкнуто (демо)",
      } as T;
    case "delete_releases": {
      const ids = new Set((args.releaseIds as string[]) ?? []);
      releases = releases.filter((r) => !ids.has(r.id));
      return ids.size as T;
    }
    case "merge_artists": {
      const srcs = new Set((args.sourceArtists as string[]) ?? []);
      const target = String(args.targetArtist ?? "").trim();
      let count = 0;
      if (target) {
        releases = releases.map((r) => {
          if (srcs.has(r.artist)) {
            count++;
            return { ...r, artist: target };
          }
          return r;
        });
      }
      return count as T;
    }
    case "bulk_set_releases_artist": {
      const ids = new Set((args.releaseIds as string[]) ?? []);
      const target = String(args.artist ?? "").trim();
      let count = 0;
      if (target) {
        releases = releases.map((r) => {
          if (ids.has(r.id)) {
            count++;
            return { ...r, artist: target };
          }
          return r;
        });
      }
      return count as T;
    }
    case "import_ytmusic_release": {
      const id = `ytm-col-${Date.now()}`;
      const items = (args.items as Array<{ video_id: string; title: string; artist: string; duration_ms?: number }>) ?? [];
      releases = [
        {
          id,
          title: String(args.title ?? "YT Music Collection"),
          artist: String(args.artist ?? "YouTube Music"),
          edition: "YT Music",
          year: (args.year as number | null) ?? null,
          media_type: String(args.mediaType ?? "cd") as "cd",
          parent_boxset_id: null,
          shelf_id: null,
          sort_order: 0,
          custom_extras_json: null,
          cover_path: (args.coverUrl as string | null) ?? null,
          rating: 0,
          track_count: items.length,
          total_duration_ms: items.reduce((a, b) => a + (b.duration_ms ?? 0), 0),
          stickers: [],
        },
        ...releases,
      ];
      return id as T;
    }
    default:
      return undefined as T;
  }
}
