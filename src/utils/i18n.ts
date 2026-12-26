import type { AppLanguage, LibraryTab, SortMode } from "../types";

export interface UiStrings {
  tabs: Record<LibraryTab, string>;
  sort: Record<SortMode, string>;
  play: string;
  pause: string;
  searchPlaceholder: string;
  editLibraryTitle: string;
  rescanTitle: string;
  coverFlowTitle: string;
  backToShelf: string;
  settings: string;
  clearFilter: string;
  albumsWord: string;
  albumWord: string;
  tracksWord: string;
  editionsLabel: string;
  ungroupEdition: string;
  noTracks: string;
  newPlaylistPlaceholder: string;
  create: string;
  mergeArtists: string;
  done: string;
}

const UK: UiStrings = {
  tabs: {
    all: "Усі",
    albums: "Альбоми",
    songs: "Треки",
    playlists: "Плейлисти",
    artists: "Виконавці",
    ytmusic: "YT Music",
  },
  sort: {
    title: "А–Я",
    release_date: "Рік",
    color: "Колір",
  },
  play: "Відтворити",
  pause: "Пауза",
  searchPlaceholder: "Пошук альбому чи треку...",
  editLibraryTitle: "Редактор бібліотеки: вибір, видалення, об'єднання артистів і видань",
  rescanTitle: "Пересканувати всі папки з музикою",
  coverFlowTitle: "Перейти в Cover Flow",
  backToShelf: "Повернутися до полиці",
  settings: "Налаштування",
  clearFilter: "Скинути фільтр",
  albumsWord: "альбомів",
  albumWord: "альбом",
  tracksWord: "треків",
  editionsLabel: "Видання",
  ungroupEdition: "Роз'єднати видання",
  noTracks: "Треків не знайдено.",
  newPlaylistPlaceholder: "Новий плейлист...",
  create: "Створити",
  mergeArtists: "Об'єднати артистів",
  done: "Готово",
};

const EN: UiStrings = {
  tabs: {
    all: "All",
    albums: "Albums",
    songs: "Songs",
    playlists: "Playlists",
    artists: "Artists",
    ytmusic: "YT Music",
  },
  sort: {
    title: "Title A–Z",
    release_date: "Release Date",
    color: "Color",
  },
  play: "Play",
  pause: "Pause",
  searchPlaceholder: "Search album or track...",
  editLibraryTitle: "Library Editor: select, delete, merge artists & editions",
  rescanTitle: "Rescan all music folders",
  coverFlowTitle: "Open Cover Flow",
  backToShelf: "Back to shelf",
  settings: "Settings",
  clearFilter: "Clear filter",
  albumsWord: "albums",
  albumWord: "album",
  tracksWord: "tracks",
  editionsLabel: "Editions",
  ungroupEdition: "Ungroup edition",
  noTracks: "No tracks found.",
  newPlaylistPlaceholder: "New playlist...",
  create: "Create",
  mergeArtists: "Merge Artists",
  done: "Done",
};

export function getStrings(lang: AppLanguage | string | undefined): UiStrings {
  return lang === "en" ? EN : UK;
}
